/* 以打开的目录描述符为锚点，不跟随中间路径里的符号链接。 */
#include <dirent.h>
#include <stdio.h>
#include <stdlib.h>

static int managed_parent(const char *anchor, char *path, const char **name) {
    char *separator = strrchr(path, '/');
    *name = separator == NULL ? path : separator + 1;
    if (!is_component(*name)) { errno = EINVAL; return -1; }
    if (separator == NULL) return open(anchor, directory_flags);
    *separator = '\0';
    return open_target_directory(anchor, path);
}

/* 逻辑路径最长 4095 字节。前面另留出访客根的固定前缀。 */
#define MANAGED_PATH_CAPACITY (PATH_MAX + 32)
#define MANAGED_IDENTITY_FIELDS 7

static int managed_open_regular(int parent, const char *name) {
    int descriptor = openat(parent, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
    if (descriptor < 0) return -1;
    struct stat info;
    if (fstat(descriptor, &info) == 0 && S_ISREG(info.st_mode)) return descriptor;
    close(descriptor);
    errno = EINVAL;
    return -1;
}

JNIEXPORT jint JNICALL
Java_io_deepseekharness_mobile_runtime_ManagedFiles_openNative(
        JNIEnv *env, jobject instance, jbyteArray anchor_bytes, jbyteArray source_bytes) {
    (void) instance;
    char anchor[PATH_MAX], source[MANAGED_PATH_CAPACITY];
    if (anchor_bytes == NULL || source_bytes == NULL ||
        !read_string(env, anchor_bytes, anchor, sizeof(anchor)) ||
        !read_string(env, source_bytes, source, sizeof(source))) return -1;
    const char *name = NULL;
    int parent = managed_parent(anchor, source, &name);
    if (parent < 0) return -1;
    int descriptor = managed_open_regular(parent, name);
    close(parent);
    return descriptor;
}

static int managed_delete(int parent, const char *name) {
    struct stat info;
    if (fstatat(parent, name, &info, AT_SYMLINK_NOFOLLOW) != 0) return -1;
    if (!S_ISDIR(info.st_mode)) return unlinkat(parent, name, 0);
    int child = openat(parent, name, directory_flags);
    if (child < 0) return -1;
    DIR *directory = fdopendir(child);
    if (directory == NULL) { close(child); return -1; }
    int result = 0;
    while (result == 0) {
        errno = 0;
        struct dirent *entry = readdir(directory);
        if (entry == NULL) { result = errno == 0 ? 0 : -1; break; }
        if (is_component(entry->d_name)) result = managed_delete(child, entry->d_name);
    }
    int error = errno;
    closedir(directory);
    if (result == 0) return unlinkat(parent, name, AT_REMOVEDIR);
    errno = error;
    return -1;
}

static int managed_copy_data(int input, int output) {
    char buffer[32768];
    for (;;) {
        ssize_t count = TEMP_FAILURE_RETRY(read(input, buffer, sizeof(buffer)));
        if (count < 0) return -1;
        if (count == 0) return 0;
        for (ssize_t offset = 0; offset < count;) {
            ssize_t written = TEMP_FAILURE_RETRY(write(output, buffer + offset, (size_t) (count - offset)));
            if (written <= 0) { if (written == 0) errno = EIO; return -1; }
            offset += written;
        }
    }
}

static int managed_create_file(int parent, const char *name, int input, mode_t mode) {
    int output = openat(parent, name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, mode);
    if (output < 0) return -1;
    int result = input < 0 ? 0 : managed_copy_data(input, output);
    int error = errno;
    if (close(output) != 0 && result == 0) { result = -1; error = errno; }
    if (result != 0) unlinkat(parent, name, 0);
    errno = error;
    return result;
}

/* 与 Kotlin 的文件身份长度和大小字段位置保持一致。 */
static void managed_file_identity(const struct stat *info, jlong found[MANAGED_IDENTITY_FIELDS]) {
    const jlong identity[] = {
        (jlong) info->st_dev, (jlong) info->st_ino, (jlong) info->st_size,
        (jlong) info->st_mtim.tv_sec, (jlong) info->st_mtim.tv_nsec,
        (jlong) info->st_ctim.tv_sec, (jlong) info->st_ctim.tv_nsec,
    };
    memcpy(found, identity, sizeof(identity));
}

JNIEXPORT jlongArray JNICALL
Java_io_deepseekharness_mobile_runtime_ManagedFiles_identityNative(
        JNIEnv *env, jobject instance, jint descriptor) {
    (void) instance;
    struct stat info;
    if (descriptor < 0 || fstat(descriptor, &info) != 0) return NULL;
    jlong found[MANAGED_IDENTITY_FIELDS];
    managed_file_identity(&info, found);
    jlongArray identity = (*env)->NewLongArray(env, MANAGED_IDENTITY_FIELDS);
    if (identity != NULL) (*env)->SetLongArrayRegion(env, identity, 0, MANAGED_IDENTITY_FIELDS, found);
    return identity;
}

static bool managed_same_file(const struct stat *info, const jlong *expected) {
    jlong found[MANAGED_IDENTITY_FIELDS];
    managed_file_identity(info, found);
    return S_ISREG(info->st_mode) && memcmp(found, expected, sizeof(found)) == 0;
}

static int managed_check_original(int parent, const char *name, const jlong *expected, struct stat *info) {
    if (fstatat(parent, name, info, AT_SYMLINK_NOFOLLOW) == 0 && managed_same_file(info, expected)) return 0;
    errno = ESTALE;
    return -1;
}

static int managed_preserve_mode(int descriptor, mode_t original_mode) {
    struct stat info;
    if (fstat(descriptor, &info) != 0) return -1;
    // 共享存储可能固定映射权限并拒绝 fchmod。权限一致时，无需额外设置。
    if ((info.st_mode & 0777) == (original_mode & 0777)) return 0;
    return fchmod(descriptor, original_mode & 0777);
}

/* 在同一目录发布完整的新内容，保留原权限并在提交前复核目标身份。 */
static int managed_replace(int parent, const char *name, const char *upload, const jlong *expected) {
    struct stat original;
    if (managed_check_original(parent, name, expected, &original) != 0) return -1;
    const char *staged_name = strrchr(upload, '/');
    if (staged_name == NULL || strncmp(staged_name + 1, "dsh-upload-", 11) != 0) { errno = EINVAL; return -1; }
    char pending[NAME_MAX + 1];
    int length = snprintf(pending, sizeof(pending), ".dsh-file-tmp-%s", staged_name + 1);
    if (length < 0 || (size_t) length >= sizeof(pending)) { errno = EINVAL; return -1; }
    int result = (int) syscall(SYS_renameat2, AT_FDCWD, upload, parent, pending, RENAME_NOREPLACE);
    if (result != 0 && (errno == EXDEV || errno == EINVAL || errno == ENOSYS || errno == EOPNOTSUPP)) {
        int input = open(upload, O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
        if (input < 0) return -1;
        result = managed_create_file(parent, pending, input, 0600);
        int error = errno;
        close(input);
        errno = error;
    }
    if (result != 0) return -1;
    int staged = managed_open_regular(parent, pending);
    if (staged < 0) result = -1;
    else {
        result = managed_preserve_mode(staged, original.st_mode);
        if (result == 0) result = fsync(staged);
        int error = errno;
        close(staged);
        errno = error;
    }
    if (result == 0) result = managed_check_original(parent, name, expected, &original);
    if (result == 0) result = renameat(parent, pending, parent, name);
    int error = errno;
    if (result != 0) unlinkat(parent, pending, 0);
    errno = error;
    return result;
}

static int managed_copy_link(int source, const char *name, int target, const char *target_name) {
    char *link = malloc(PATH_MAX);
    if (link == NULL) { errno = ENOMEM; return -1; }
    ssize_t size = readlinkat(source, name, link, PATH_MAX - 1);
    int result = -1;
    if (size == PATH_MAX - 1) errno = ENAMETOOLONG;
    else if (size >= 0) {
        link[size] = '\0';
        result = symlinkat(link, target, target_name);
    }
    int error = errno;
    free(link);
    errno = error;
    return result;
}

static int managed_copy(int source, const char *name, int target, const char *target_name) {
    struct stat info;
    if (fstatat(source, name, &info, AT_SYMLINK_NOFOLLOW) != 0) return -1;
    if (S_ISREG(info.st_mode)) {
        int input = openat(source, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
        if (input < 0) return -1;
        int result = -1;
        if (fstat(input, &info) == 0) {
            if (S_ISREG(info.st_mode)) result = managed_create_file(target, target_name, input, info.st_mode & 0777);
            else errno = EINVAL;
        }
        int error = errno;
        close(input);
        errno = error;
        return result;
    }
    if (S_ISLNK(info.st_mode)) return managed_copy_link(source, name, target, target_name);
    if (!S_ISDIR(info.st_mode)) { errno = EINVAL; return -1; }

    int child = openat(source, name, directory_flags);
    if (child < 0) return -1;
    DIR *directory = fdopendir(child);
    if (directory == NULL) { close(child); return -1; }
    int result = mkdirat(target, target_name, 0700);
    bool created = result == 0;
    int output = created ? openat(target, target_name, directory_flags) : -1;
    if (output < 0) result = -1;
    while (result == 0) {
        errno = 0;
        struct dirent *entry = readdir(directory);
        if (entry == NULL) { result = errno == 0 ? 0 : -1; break; }
        if (is_component(entry->d_name)) result = managed_copy(child, entry->d_name, output, entry->d_name);
    }
    if (result == 0) result = managed_preserve_mode(output, info.st_mode);
    int error = errno;
    if (output >= 0) close(output);
    closedir(directory);
    if (created && result != 0) managed_delete(target, target_name);
    errno = error;
    return result;
}

JNIEXPORT jint JNICALL
Java_io_deepseekharness_mobile_runtime_ManagedFiles_mutateNative(
        JNIEnv *env, jobject instance, jbyteArray action_bytes, jbyteArray anchor_bytes,
        jbyteArray source_bytes, jbyteArray destination_bytes, jbyteArray upload_bytes,
        jlongArray expected_identity) {
    (void) instance;
    char action[16], anchor[PATH_MAX], source[MANAGED_PATH_CAPACITY], destination[MANAGED_PATH_CAPACITY], upload[PATH_MAX];
    if (action_bytes == NULL || anchor_bytes == NULL || source_bytes == NULL ||
        !read_string(env, action_bytes, action, sizeof(action)) ||
        !read_string(env, anchor_bytes, anchor, sizeof(anchor)) ||
        !read_string(env, source_bytes, source, sizeof(source)) ||
        (destination_bytes != NULL && !read_string(env, destination_bytes, destination, sizeof(destination))) ||
        (upload_bytes != NULL && !read_string(env, upload_bytes, upload, sizeof(upload)))) return 4;

    jlong expected[MANAGED_IDENTITY_FIELDS];
    const bool replacing = strcmp(action, "replace") == 0;
    if (replacing) {
        if (upload_bytes == NULL || expected_identity == NULL ||
            (*env)->GetArrayLength(env, expected_identity) != MANAGED_IDENTITY_FIELDS) return 4;
        (*env)->GetLongArrayRegion(env, expected_identity, 0, MANAGED_IDENTITY_FIELDS, expected);
        if ((*env)->ExceptionCheck(env)) return 4;
    }

    const char *name = NULL;
    int parent = managed_parent(anchor, source, &name);
    int result = -1;
    if (parent >= 0) {
        if (strcmp(action, "folder") == 0) result = mkdirat(parent, name, 0755);
        else if (strcmp(action, "file") == 0) result = managed_create_file(parent, name, -1, 0644);
        else if (strcmp(action, "delete") == 0) result = managed_delete(parent, name);
        else if (replacing) result = managed_replace(parent, name, upload, expected);
        else if (strcmp(action, "upload") == 0 && upload_bytes != NULL) {
            result = (int) syscall(SYS_renameat2, AT_FDCWD, upload, parent, name, RENAME_NOREPLACE);
            if (result != 0 && errno == EXDEV) {
                int input = open(upload, O_RDONLY | O_NOFOLLOW | O_CLOEXEC);
                if (input >= 0) {
                    result = managed_create_file(parent, name, input, 0644);
                    int error = errno;
                    close(input);
                    errno = error;
                }
            }
        } else if (destination_bytes != NULL) {
            const char *target_name = NULL;
            int target = managed_parent(anchor, destination, &target_name);
            if (target >= 0) {
                if (strcmp(action, "move") == 0)
                    result = (int) syscall(SYS_renameat2, parent, name, target, target_name, RENAME_NOREPLACE);
                else if (strcmp(action, "copy") == 0)
                    result = managed_copy(parent, name, target, target_name);
                else errno = EINVAL;
                int error = errno;
                close(target);
                errno = error;
            }
        } else errno = EINVAL;
        int error = errno;
        close(parent);
        errno = error;
    }
    if (result == 0) return 0;
    if (errno == EEXIST || errno == ENOTEMPTY) return 1;
    if (errno == ENOENT || errno == ENOTDIR || errno == ELOOP) return 2;
    if (errno == ENOSPC || errno == EDQUOT) return 3;
    if (errno == ESTALE) return 5;
    return 4;
}

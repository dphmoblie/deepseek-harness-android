#include <jni.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdbool.h>
#include <stdint.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

// 在宿主上核对模块树，避免每次解析都穿过 PRoot。只读取元数据，不读取脚本或工作区内容。
// 目录顺序变化最多造成一次保守失效；遍历量、深度和耗时均有上限，异常时退回原解析器。
#define CHUNK 16384
static const int dir_flags = O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW;

typedef struct {
    JNIEnv *env;
    jobject digest;
    jmethodID update;
    jbyteArray chunk;
    unsigned char buffer[CHUNK];
    size_t used;
    size_t entries;
    bool profile;
    struct timespec started;
} Inventory;

static bool flush_inventory(Inventory *s) {
    JNIEnv *env = s->env;
    const jsize len = (jsize)s->used;
    (*env)->SetByteArrayRegion(env, s->chunk, 0, len, (const jbyte *)s->buffer);
    if ((*env)->ExceptionCheck(env)) return false;
    (*env)->CallVoidMethod(env, s->digest, s->update, s->chunk, 0, len);
    s->used = 0;
    return !(*env)->ExceptionCheck(env);
}

static bool feed(Inventory *s, const void *bytes, size_t len) {
    if (len > CHUNK || (len > CHUNK - s->used && !flush_inventory(s))) return false;
    memcpy(s->buffer + s->used, bytes, len);
    s->used += len;
    return true;
}

static bool within_budget(Inventory *s) {
    if (++s->entries > 150000) return false;
    if (s->entries % 256 != 0) return true;
    struct timespec now;
    if (clock_gettime(CLOCK_MONOTONIC, &now) != 0) return false;
    return (now.tv_sec - s->started.tv_sec) * 1000 +
           (now.tv_nsec - s->started.tv_nsec) / 1000000 < 1200;
}

static bool record_entry(Inventory *s, const char *name, const struct stat *st, unsigned depth) {
    // 纳秒级变更时间也参与摘要，覆盖原地写入、恢复原修改时间、替换同名文件等情况。
    const uint64_t fields[] = { depth, st->st_dev, st->st_ino, st->st_mode, (uint64_t)st->st_size,
        (uint64_t)st->st_mtim.tv_sec, (uint64_t)st->st_mtim.tv_nsec, (uint64_t)st->st_ctim.tv_sec, (uint64_t)st->st_ctim.tv_nsec };
    return feed(s, fields, sizeof(fields)) && feed(s, name, strlen(name) + 1);
}

static bool walk(Inventory *s, int parent, const char *name, unsigned depth) {
    if (depth > 48 || !within_budget(s)) return false;
    struct stat st;
    if (fstatat(parent, name, &st, AT_SYMLINK_NOFOLLOW) != 0 || !record_entry(s, name, &st, depth)) return false;
    if (S_ISREG(st.st_mode)) return true;
    if (S_ISLNK(st.st_mode)) {
        // 记录链接本身和指向，不跨越链接；安装树外的任意跳转不适用缓存。
        char target[PATH_MAX];
        ssize_t n = readlinkat(parent, name, target, sizeof(target));
        if (n <= 0 || (size_t)n >= sizeof(target)) return false;
        target[n] = '\0';
        if (target[0] == '/') {
            // 切换独立版再切回内置版后，profile 目录会使用指向 /opt/dsh/ 的绝对软链；
            // 仅放行严格位于 /opt/dsh/ 树内且无上级穿越的绝对目标。
            if (!s->profile || strncmp(target, "/opt/dsh/", 9) != 0) return false;
            if (strstr(target, "/../") || (n >= 3 && !strcmp(target + n - 3, "/.."))) return false;
            return feed(s, target, (size_t)n + 1);
        }
        if (s->profile) return feed(s, target, (size_t)n + 1);
        const char *part = target;
        unsigned level = depth;
        while (strncmp(part, "../", 3) == 0) {
            if (level <= 1) return false;
            level--;
            part += 3;
        }
        if (strstr(part, "/../") || !strcmp(part, "..") || (n >= 3 && !strcmp(target + n - 3, "/.."))) return false;
        return feed(s, target, (size_t)n + 1);
    }
    if (!S_ISDIR(st.st_mode)) return false;
    int fd = openat(parent, name, dir_flags);
    if (fd < 0) return false;
    DIR *dir = fdopendir(fd);
    if (dir == NULL) { close(fd); return false; }
    bool ok = true;
    while (ok) {
        errno = 0;
        struct dirent *entry = readdir(dir);
        if (entry == NULL) { ok = errno == 0; break; }
        if (!strcmp(entry->d_name, ".") || !strcmp(entry->d_name, "..")) continue;
        ok = walk(s, fd, entry->d_name, depth + 1);
    }
    closedir(dir);
    return ok;
}

// 从受控运行时根逐层打开固定目录。不能让访客通过替换祖先目录把宿主引向外部文件。
JNIEXPORT jboolean JNICALL
Java_io_deepseekharness_mobile_runtime_ModuleInventory_updateNative(
    JNIEnv *env, jobject self, jbyteArray root, jobject digest) {
    (void)self;
    if (root == NULL || digest == NULL) return JNI_FALSE;
    char path[PATH_MAX];
    const jsize len = (*env)->GetArrayLength(env, root);
    if (len < 1 || (size_t)len >= sizeof(path)) return JNI_FALSE;
    (*env)->GetByteArrayRegion(env, root, 0, len, (jbyte *)path);
    if ((*env)->ExceptionCheck(env) || memchr(path, 0, (size_t)len) || path[0] != '/') return JNI_FALSE;
    path[len] = '\0';
    Inventory s = { .env = env, .digest = digest };
    if (clock_gettime(CLOCK_MONOTONIC, &s.started) != 0) return JNI_FALSE;
    jclass cls = (*env)->GetObjectClass(env, digest);
    if (cls == NULL) return JNI_FALSE;
    s.update = (*env)->GetMethodID(env, cls, "update", "([BII)V");
    if (s.update == NULL) return JNI_FALSE;
    s.chunk = (*env)->NewByteArray(env, CHUNK);
    if (s.chunk == NULL) return JNI_FALSE;
    int base = open(path, dir_flags);
    if (base < 0) return JNI_FALSE;
    int opt = openat(base, "opt", dir_flags);
    bool ok = opt >= 0 && walk(&s, opt, "dsh", 0);
    if (opt >= 0) close(opt);
    const char *parts[] = { "root", ".dsh", "profiles" };
    for (size_t i = 0; ok && i < sizeof(parts) / sizeof(parts[0]); i++) {
        int next = openat(base, parts[i], dir_flags);
        close(base);
        base = next;
        ok = base >= 0;
    }
    // 这里只记录配置档的链接，解析表本身只允许 /opt/dsh/node_modules 中的模块。
    s.profile = true;
    if (ok) ok = walk(&s, base, "node_modules", 0);
    if (base >= 0) close(base);
    return ok && flush_inventory(&s) ? JNI_TRUE : JNI_FALSE;
}

// 私有 Unix 串口只接收白名单事件和一次性会话，唯一能发给客体的是固定停止信号。
#include <AbilityKit/native_child_process.h>
#include <napi/native_api.h>
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>
#include "identity.h"

#define DIR "/data/storage/el2/base/haps/entry/files/"
#define CONTROL DIR "coexist.sock"
#define NET "user,id=net,hostfwd=tcp:127.0.0.1:3189-:3189"
#define BOOT "root=/dev/vda rootfstype=ext4 rootwait ro console=ttyAMA0 init=/coexist/init.sh panic=2 loglevel=4"
#define LAB_DISK DIR "pluginlab.qcow2"
#define ENTRY "libcoexist.so:RunGuest"
static int server = -1, channel = -1;
static int networkOn, experiment;
static bool foreground = false;
static atomic_bool ended = false;
static char input[4096];
static size_t used = 0;

static napi_value text(napi_env env, const char *s) {
    napi_value r = NULL;
    if (!env || !s || napi_create_string_utf8(env, s, NAPI_AUTO_LENGTH, &r) != napi_ok) return NULL;
    return r;
}

static void disconnect(void) {
    if (channel >= 0) close(channel);
    if (server >= 0) close(server);
    server = channel = -1;
    used = 0;
    memset(input, 0, sizeof(input));
}

static bool listenPrivate(void) {
    struct sockaddr_un addr = {.sun_family = AF_UNIX};
    if (sizeof(CONTROL) > sizeof(addr.sun_path)) return false;
    memcpy(addr.sun_path, CONTROL, sizeof(CONTROL));
    struct stat st;
    if (lstat(CONTROL, &st) == 0 && (!S_ISSOCK(st.st_mode) || unlink(CONTROL))) return false;
    server = socket(AF_UNIX, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
    return server >= 0 && bind(server, (struct sockaddr *)&addr, sizeof(addr)) == 0 &&
           chmod(CONTROL, 0600) == 0 && listen(server, 1) == 0;
}

static bool regular(const char *name) {
    struct stat st;
    return name && !lstat(name, &st) && S_ISREG(st.st_mode) && st.st_size > 0 && st.st_uid == getuid()
        && st.st_nlink == 1 && !chmod(name, 0600);
}

// 使用只读系统盘、独立用户盘，不映射宿主文件系统、监视器、调试器或设备指令。
static void *machine(void *mode) {
    const bool online = mode == &networkOn;
    const bool lab = PLUGIN_LAB && mode == &experiment;
    void *lib = dlopen("libqemu-system-aarch64.so", RTLD_NOW);
    typedef int (*VmMain)(int, const char **);
    VmMain run = lib ? (VmMain)dlsym(lib, "qemu_system_entry") : NULL;
    const char *args[] = {
        "coexist", "-machine", "virt", "-cpu", "max,sve=off", "-accel", "tcg,thread=multi",
        "-smp", "2", "-m", "768M", "-display", "none", "-nodefaults", "-no-reboot", "-monitor", "none",
        "-serial", "unix:" CONTROL, "-kernel", DIR "kernel.bin",
        "-drive", "if=none,id=os,file=" DIR "system.qcow2,format=qcow2,readonly=on",
        "-device", "virtio-blk-pci,drive=os",
        "-drive", lab ? "if=none,id=data,file=" LAB_DISK ",format=qcow2" : "if=none,id=data,file=" DIR DATA_FILE ",format=qcow2",
        "-device", "virtio-blk-pci,drive=data", "-append",
        lab ? BOOT " coexist.pluginlab=1" : BOOT,
        // 实验不配置网络后端和转发端口，也不挂载对话盘。
        lab ? "-nic" : "-netdev", lab ? "none" : (online ? NET : NET ",restrict=on"),
        lab ? NULL : "-device", lab ? NULL : "virtio-net-pci,netdev=net,romfile=", NULL
    };
    int count = 0;
    while (args[count]) count++;
    if (run) run(count, args);
    atomic_store(&ended, true);
    return NULL;
}

static bool launch(bool online, bool lab, bool wait) {
    if (lab && (!PLUGIN_LAB || online)) return false;
    pthread_t task;
    pthread_attr_t attr;
    if (pthread_attr_init(&attr)) return false;
    int rc = pthread_attr_setstacksize(&attr, 8u * 1024u * 1024u);
    if (!rc) rc = pthread_create(&task, &attr, machine, lab ? &experiment : (online ? &networkOn : NULL));
    pthread_attr_destroy(&attr);
    if (rc) return false;
    return (wait ? pthread_join(task, NULL) : pthread_detach(task)) == 0;
}

__attribute__((visibility("default"))) void RunGuest(NativeChildProcess_Args args) {
    if (!args.entryParams) return;
    bool lab = PLUGIN_LAB && !strcmp(args.entryParams, "pluginlab");
    bool online = !strcmp(args.entryParams, "online");
    if (!lab && !online && strcmp(args.entryParams, "offline")) return;
    launch(online, lab, true);
}

static napi_value start(napi_env env, napi_callback_info info) {
    napi_value arg[3];
    size_t count = 3;
    bool online = false, lab = false;
    if (!env || !info || napi_get_cb_info(env, info, &count, arg, NULL, NULL) != napi_ok || count != 2 ||
        napi_get_value_bool(env, arg[0], &online) != napi_ok || napi_get_value_bool(env, arg[1], &lab) != napi_ok ||
        (lab && (!PLUGIN_LAB || online))) return text(env, "MODE");
    if (server >= 0 || channel >= 0 || foreground) return text(env, "BUSY");
    if (!regular(DIR "kernel.bin") || !regular(DIR "system.qcow2") || !regular(lab ? LAB_DISK : DIR DATA_FILE)) return text(env, "DISK");
    if (!listenPrivate()) { disconnect(); return text(env, "IPC"); }
    NativeChildProcess_Args args = {.entryParams = lab ? "pluginlab" : (online ? "online" : "offline")};
    NativeChildProcess_Options opts = {.isolationMode = NCP_ISOLATION_MODE_NORMAL};
    int32_t pid = 0;
    int rc = OH_Ability_StartNativeChildProcess(ENTRY, args, opts, &pid);
    if (rc == NCP_NO_ERROR && pid > 0) return text(env, "CHILD");
    // 部分手机没有子进程能力。前台进程的 QEMU 全局状态不允许二次初始化。
    if ((rc == NCP_ERR_NOT_SUPPORTED || rc == NCP_ERR_MULTI_PROCESS_DISABLED) && launch(online, lab, false)) {
        foreground = true;
        return text(env, "FOREGROUND");
    }
    disconnect();
    return text(env, "CHILD_ERROR");
}

static bool valid(const char *s) {
    const char *events[] = {"BOOT", "NEW", "REOPEN", "SANDBOX", "SHELL", "PTY", "SPAWN", "DONE", "CLEAN", "FAILED"};
    if (!s) return false;
    if (PLUGIN_LAB && (!strcmp(s, "LINKS") || !strcmp(s, "UPDATED") || !strcmp(s, "ROLLBACK") || !strcmp(s, "GUARDED"))) return true;
    for (size_t i = 0; i < sizeof(events) / sizeof(*events); i++) if (!strcmp(s, events[i])) return true;
    return !strncmp(s, "SESSION dsh-auth-", 17) && strlen(s) < 1280 &&
           strspn(s + 8, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-=") == strlen(s + 8);
}

static napi_value pollEvent(napi_env env, napi_callback_info info) {
    if (!env || !info) return NULL;
    if (server < 0) return text(env, "EXIT");
    if (channel < 0) {
        channel = accept4(server, NULL, NULL, SOCK_NONBLOCK | SOCK_CLOEXEC);
        if (channel < 0) {
            if (atomic_load(&ended)) { disconnect(); return text(env, "EXIT"); }
            return text(env, "");
        }
    }
    for (int i = 0; i < 32; i++) {
        char *end = memchr(input, '\n', used);
        if (end) {
            *end = 0;
            if (end > input && end[-1] == '\r') end[-1] = 0;
            napi_value event = !strncmp(input, "COEX_", 5) && valid(input + 5) ? text(env, input + 5) : NULL;
            size_t length = (size_t)(end - input) + 1;
            used -= length;
            memmove(input, input + length, used);
            memset(input + used, 0, length);
            if (event) return event;
            continue;
        }
        if (used == sizeof(input)) { disconnect(); return text(env, "EXIT"); }
        ssize_t n = recv(channel, input + used, sizeof(input) - used, MSG_DONTWAIT);
        if (n < 0 && (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK)) break;
        if (n <= 0) { disconnect(); return text(env, "EXIT"); }
        used += (size_t)n;
    }
    return text(env, "");
}

static napi_value stop(napi_env env, napi_callback_info info) {
    if (!env || !info) return NULL;
    return text(env, channel >= 0 && send(channel, "STOP\n", 5, MSG_NOSIGNAL | MSG_DONTWAIT) == 5 ? "SENT" : "WAIT");
}

// 只有本应用的普通文件可收紧权限，不能传入路径或任意模式。
static napi_value protect(napi_env env, napi_callback_info info) {
    size_t count = 2;
    napi_value arg[2];
    int32_t fd = -1;
    struct stat st;
    if (!env || !info || napi_get_cb_info(env, info, &count, arg, NULL, NULL) != napi_ok || count != 1 ||
        napi_get_value_int32(env, arg[0], &fd) != napi_ok || fd < 3 || fstat(fd, &st) ||
        !S_ISREG(st.st_mode) || st.st_uid != getuid() || st.st_nlink != 1 || fchmod(fd, 0600)) return text(env, "DENIED");
    return text(env, "OK");
}

static napi_value init(napi_env env, napi_value exports) {
    napi_property_descriptor methods[] = {
        {"start", NULL, start, NULL, NULL, NULL, napi_default, NULL},
        {"event", NULL, pollEvent, NULL, NULL, NULL, napi_default, NULL},
        {"stop", NULL, stop, NULL, NULL, NULL, napi_default, NULL},
        {"protect", NULL, protect, NULL, NULL, NULL, napi_default, NULL}
    };
    if (!env || !exports || napi_define_properties(env, exports, 4, methods) != napi_ok) return NULL;
    return exports;
}
static napi_module mod = {.nm_version=1, .nm_register_func=init, .nm_modname="coexist"};
__attribute__((constructor)) static void load(void) { napi_module_register(&mod); }

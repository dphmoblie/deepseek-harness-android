#!/bin/bash
# 仅作客体 PID 1：挂载固定设备，关机前卸载；不接受外部路径或命令。
set -eu
umask 077
export PATH=/usr/bin:/usr/sbin:/bin:/sbin
bb() { /boot-tools/ld-musl-aarch64.so.1 /busybox "$@"; }
trap 'sync; bb poweroff -f' EXIT
mount -t proc proc /proc
mount -t sysfs sysfs /sys
if [ ! -c /dev/console ]; then mount -t devtmpfs devtmpfs /dev; fi
mkdir -p /dev/pts /dev/shm
mount -t devpts devpts /dev/pts
mount -t tmpfs -o mode=1777,nosuid,nodev,size=64m tmpfs /dev/shm
mount -t tmpfs -o mode=1777,nosuid,nodev,size=128m tmpfs /tmp
mount -t tmpfs -o nosuid,nodev,size=16m tmpfs /run
exec 3<>/dev/ttyAMA0
stty -echo <&3
echo COEX_BOOT >&3
bb ifconfig lo up
# 实验模式无网卡，只在专用空白数据盘上运行固定脚本，不走对话初始化。
case " $(cat /proc/cmdline) " in
  *" coexist.pluginlab=1 "*)
    [ -f /coexist/plugin-lab.cjs ] && [ ! -e /sys/class/net/eth0 ] || exit 1
    set -- /opt/node/bin/node /coexist/plugin-lab.cjs ;;
  *)
    bb ifconfig eth0 10.0.2.15 netmask 255.255.255.0 up
    bb route add default gw 10.0.2.2
    set -- /bin/bash /coexist/user.sh ;;
esac
mount -t ext4 -o nosuid,nodev /dev/vdb /root
chown 1000:1000 /root
chmod 700 /root
# 系统盘只读。普通用户首次初始化出错时不覆盖已有内容。
if setpriv --reuid=1000 --regid=1000 --clear-groups --no-new-privs "$@" <&3 >&3 3>&-; then
  echo COEX_DONE >&3
else
  echo COEX_FAILED >&3
fi
sync
if umount /root; then echo COEX_CLEAN >&3; fi

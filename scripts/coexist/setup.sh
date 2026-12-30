set -e
mount -t proc proc /proc
mount -t sysfs sysfs /sys
trap 'sync; poweroff -f' EXIT
mount -t ext4 /dev/vde /mnt
cd /mnt
tar xf /dev/vdc
echo EXTRACTED
mkdir -p boot-tools opt/labtools coexist seed
cp /bin/busybox busybox
cp /lib/ld-musl-aarch64.so.1 boot-tools/ld-musl-aarch64.so.1
tar xf /dev/vdd -C opt/labtools
tar xf /dev/vdg -C coexist
chmod 755 coexist/init.sh
printf '%s\n' 'dsh:x:1000:1000:dsh:/root:/bin/bash' >>etc/passwd
printf '%s\n' 'dsh:x:1000:' >>etc/group
printf '127.0.0.1 localhost\n' >etc/hosts
printf 'nameserver 10.0.2.3\n' >etc/resolv.conf
find usr -type f -perm -4000 -exec chmod u-s '{}' +
find usr -type f -perm -2000 -exec chmod g-s '{}' +
[ -x opt/node/bin/node ] && [ -x usr/local/bin/dsh ] && [ -x opt/labtools/usr/bin/bwrap ] || exit 1
[ usr/bin/perl -ef usr/bin/perl5.38.2 ]
[ usr/bin/uncompress -ef usr/bin/gunzip ]
[ ! -e usr/local/bin/dsh-device ]
cp -a root/.dsh seed/
find seed -type d -exec chmod 755 '{}' +
chmod 600 seed/.dsh/profiles/web/*
find seed -type f -exec chown 1000:1000 '{}' +
sync
cd /
umount /mnt
mount -t ext4 -o ro /dev/vde /mnt
cd /mnt
tar cf /dev/vdf opt/dsh opt/node root/.dsh/profiles/node_modules root/.dsh/profiles/web usr/local/bin/dsh
cd /
umount /mnt
echo PREPARED_OK

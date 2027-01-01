#!/bin/bash
set -eu
[ "$EUID" = 1000 ]
export NO_COLOR=1 PATH=/opt/labtools/usr/bin:/opt/node/bin:/usr/local/bin:/usr/bin:/bin HOME=/root USER=dsh LOGNAME=dsh SHELL=/bin/bash TERM=xterm
export DSH_PERMISSION_MODE=workspace-write LANG=C.UTF-8
cd /root
if [ ! -e .coexist-v1 ]; then
  [ ! -e .dsh ] && [ ! -L .dsh ] || exit 1
  stage=$(mktemp -d /root/.bootstrap-XXXXXXXX)
  cp -R -P /seed/.dsh "$stage/profile"
  mkdir -p workspace
  mv -T "$stage/profile" .dsh
  rmdir "$stage"
  printf '1\n' > .coexist-v1
  echo COEX_NEW
else
  [ "$(cat .coexist-v1)" = 1 ] && [ -d .dsh/profiles/web ] || exit 1
  echo COEX_REOPEN
fi
# 只接收指定数据结构，不在未知目录重置用户工作区或重新注入平台插件。
[ ! -L .dsh ] && [ ! -L workspace ] && [ -d workspace ] || exit 1
cd /root/workspace
exec node /coexist/service.cjs

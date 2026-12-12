import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { t } from '../i18n'
import { runtimeBridge } from '../platform/native'
import { errorMessage } from '../ui/messages'
import {
  HIGH_RISK_PERMISSION_CATEGORIES,
  type HighRiskPermissionCategory,
  type HighRiskPermissions,
  type HighRiskPermissionsUpdate,
  type RuntimeBridge,
} from '../platform/types'

interface HighRiskCategoryMeta {
  id: HighRiskPermissionCategory
  tier: 'elevated' | 'high' | 'critical'
  title: string
  description: string
}

interface HighRiskCategoryGroup {
  id: string
  title: string
  items: readonly HighRiskCategoryMeta[]
}

const HIGH_RISK_CATEGORY_GROUPS: readonly HighRiskCategoryGroup[] = [
  {
    id: 'files_storage',
    title: '一、文件与存储修改（6 项）',
    items: [
      {
        id: 'core_partition_write',
        tier: 'high',
        title: '核心系统分区写入与重挂载',
        description: '拦截对 /system、/vendor、/product、/system_ext、/odm、/apex、/system_root 的读写重挂载及文件写入、覆盖、替换操作',
      },
      {
        id: 'system_data_destruction',
        tier: 'critical',
        title: '系统核心数据目录删除与覆写',
        description: '拦截对 /data 根目录及 /data/system、misc、vendor、apex、property、app、dalvik-cache、adb 的删除与覆写操作',
      },
      {
        id: 'shared_storage_delete',
        tier: 'critical',
        title: '内置共享存储（SD 卡）批量删除',
        description: '拦截对 /sdcard、/storage/emulated/0、/data/media/0 根目录及 DCIM、Pictures、Download、Documents 等目录的整目录或通配符删除',
      },
      {
        id: 'app_private_data_modify',
        tier: 'elevated',
        title: '应用私有数据目录修改与删除',
        description: '拦截对 /data/data、/data/user、/data/user_de 及 /sdcard/Android/data、obb 下应用私有文件的删除、截断与写入（保留只读查看与备份）',
      },
      {
        id: 'system_permissions_owner',
        tier: 'elevated',
        title: '系统目录权限、属主与安全上下文修改',
        description: '拦截对核心系统分区、/dev、/proc、/sys 及 /data 系统子目录执行 chmod、chown、chgrp、setfacl、chcon、restorecon',
      },
      {
        id: 'dev_node_write',
        tier: 'elevated',
        title: '/dev 设备节点直接写入',
        description: '拦截向 /dev/ 下非空设备节点（排除 /dev/null、/dev/zero、标准流）直接重定向或 tee 写入数据',
      },
    ],
  },
  {
    id: 'system_ops',
    title: '二、系统与内核命令（7 项）',
    items: [
      {
        id: 'dynamic_shell_eval',
        tier: 'elevated',
        title: '动态 Shell 展开与二次解释执行',
        description: '拦截 $(...)、反引号、$IFS 变量拼接、eval、exec、source 及 sh/bash/mksh -c 等动态命令变形，防止拼接绕过拦截规则',
      },
      {
        id: 'filesystem_mount',
        tier: 'elevated',
        title: '文件系统挂载与卸载',
        description: '拦截 mount 与 umount 挂载点变更命令（只读查看挂载表不受影响）',
      },
      {
        id: 'raw_device_image_tool',
        tier: 'elevated',
        title: '镜像直写与回环/映射设备工具',
        description: '拦截 dd、losetup、dmsetup 及带 of= 参数的原始镜像或设备写入命令',
      },
      {
        id: 'kernel_module_control',
        tier: 'elevated',
        title: '内核模块加载与卸载',
        description: '拦截 insmod、rmmod、modprobe 等内核模块操作',
      },
      {
        id: 'kernel_sysfs_proc_write',
        tier: 'elevated',
        title: '内核运行参数与 sysfs 写入',
        description: '拦截向 /proc/sys/ 与 /sys/(kernel|fs|module|class|devices|firmware)/ 写入内核运行参数',
      },
      {
        id: 'system_properties_write',
        tier: 'high',
        title: 'Android 系统属性与属性库修改',
        description: '拦截 setprop、resetprop（含 ctl.* 与 sys.powerctl）及直接写 /data/property、/dev/__properties__（只读 getprop 不受影响）',
      },
      {
        id: 'package_install_remove',
        tier: 'elevated',
        title: '应用安装、卸载、清空与组件禁用',
        description: '拦截 pm / cmd package 的 install、uninstall、clear、disable、disable-user、hide、suspend 操作（只读 pm list packages 不受影响）',
      },
    ],
  },
  {
    id: 'critical_hardware',
    title: '三、系统安全与底层硬件（4 项）',
    items: [
      {
        id: 'system_service_privilege',
        tier: 'high',
        title: '关键系统服务控制与嵌套特权 Shell',
        description: '拦截终止 init (PID 1)、启停 zygote/system_server/surfaceflinger/servicemanager，以及嵌套执行 su -c 与 adb shell',
      },
      {
        id: 'selinux_security_policy',
        tier: 'high',
        title: 'SELinux 强制模式与安全策略修改',
        description: '拦截 setenforce 0/permissive、写入 /sys/fs/selinux/enforce 及通过内核参数关闭 SELinux',
      },
      {
        id: 'device_power_control',
        tier: 'high',
        title: '设备重启、关机与电源触发',
        description: '拦截 reboot、poweroff、shutdown、halt、svc/cmd power、重启广播及写入 /proc/sysrq-trigger、/sys/power/',
      },
      {
        id: 'block_flash_memory_raw',
        tier: 'critical',
        title: '物理块设备、分区格式化、刷机与物理内存访问',
        description: '拦截 /dev/block 读写、mkfs/parted/fdisk/sgdisk 分区格式化、fastboot/odin/edl 刷机、reboot bootloader/recovery 及 /dev/mem、/proc/kcore 访问',
      },
    ],
  },
  {
    id: 'host_capability_unlock',
    title: '四、设备能力（6 项）',
    items: [
      {
        id: 'accessibility_system_apps',
        tier: 'high',
        title: '无障碍操作受保护系统组件与权限弹窗',
        description: '放开 android、系统设置、系统界面（SystemUI）、应用安装器与权限控制器等系统包名限制，允许无障碍读取与点击系统弹窗',
      },
      {
        id: 'accessibility_sensitive_windows',
        tier: 'critical',
        title: '无障碍读取与操作敏感窗口及密码框',
        description: '解除密码框、验证码、支付与授权窗口的整棵拦截，并在主屏与副屏无障碍树中放开可编辑输入框文本与敏感词输入',
      },
      {
        id: 'accessibility_lockscreen_and_burst',
        tier: 'high',
        title: '无障碍解除锁屏拦截与高频动作节流',
        description: '允许熄屏/锁屏状态下继续调用无障碍读取与动作，并取消主屏与副屏连续动作之间的强制冷却间隔',
      },
      {
        id: 'device_file_unrestricted',
        tier: 'high',
        title: '设备文件通道解除投递区目录与大小限制',
        description: '放开 root=device 整机绝对路径读写与建目录，并将文件通道单文件传输上限从 128 KiB 提升至 4 MiB（关闭即恢复仅限 inbox/outbox 与 128 KiB）',
      },
      {
        id: 'virtual_screen_unrestricted',
        tier: 'high',
        title: '副屏解除主屏限制与任意 URI Scheme 启动',
        description: '允许副屏 Shell 指定 displayId=0（主屏，且不要求已启动副屏会话），并放开副屏 launch 调起自定义应用 URI Scheme（仍拒绝 file/javascript/data）',
      },
      {
        id: 'storage_full_sdcard_mount',
        tier: 'high',
        title: '访客自动挂载完整共享存储（/mnt/sdcard）与 Android 目录',
        description: '下次启动 Ubuntu 访客时自动将完整内置存储挂载到 /mnt/sdcard，并放开目录白名单选择共享存储根目录与 Android/data、obb 子目录（关闭后下次启动撤除）',
      },
    ],
  },
] as const

const TIER_LABELS: Record<HighRiskCategoryMeta['tier'], string> = {
  elevated: '中高危',
  high: '高危',
  critical: '极危',
}

const PERMISSIONS_BY_TIER = (['critical', 'high', 'elevated'] as const).map(tier => ({
  tier,
  items: HIGH_RISK_CATEGORY_GROUPS.flatMap(group => group.items.filter(item => item.tier === tier)),
}))

function allCategories(allowed: boolean): HighRiskPermissionsUpdate {
  return { categories: Object.fromEntries(HIGH_RISK_PERMISSION_CATEGORIES.map(id => [id, allowed])) }
}

type PermissionsLoad =
  | { status: 'loading' }
  | { status: 'ready'; value: HighRiskPermissions }
  | { status: 'failed' }

function samePermissions(a: HighRiskPermissions, b: HighRiskPermissions): boolean {
  if (a.enabled !== b.enabled) return false
  return HIGH_RISK_PERMISSION_CATEGORIES.every(cat => a.categories[cat] === b.categories[cat])
}

export function HighRiskPermissionsCard({ bridge = runtimeBridge }: { bridge?: RuntimeBridge }) {
  const [load, setLoad] = useState<PermissionsLoad>({ status: 'loading' })
  const [pending, setPending] = useState<HighRiskPermissions | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestId = useRef(0)
  const writing = useRef(false)
  const confirmId = useId()

  const refresh = useCallback(async (currentRequest = ++requestId.current) => {
    try {
      const next = await bridge.getHighRiskPermissions()
      if (currentRequest !== requestId.current) return
      setPending(null)
      setLoad(previous => (previous.status === 'ready' && samePermissions(previous.value, next)
        ? previous
        : { status: 'ready', value: next }))
      return next
    } catch {
      if (currentRequest !== requestId.current) return
      setPending(null)
      setLoad({ status: 'failed' })
    }
  }, [bridge])

  useLayoutEffect(() => {
    // 切换桥接实例时，旧快照、在途复核与授权意图都不能带到新设备。
    setLoad({ status: 'loading' })
    setPending(null)
    setError(null)
    writing.current = false
    setBusy(false)
    void refresh()
    return () => {
      requestId.current += 1
    }
  }, [refresh])

  const applyUpdate = async (update: HighRiskPermissionsUpdate, confirmed?: HighRiskPermissions) => {
    // 从复核到写入只允许一笔操作，防止按钮禁用前的重复触发。
    if (writing.current) return
    writing.current = true
    const currentRequest = ++requestId.current
    setPending(null)
    setBusy(true)
    setError(null)
    try {
      if (confirmed) {
        // 必须逐项核对，放行总数相同也可能是另一组权限。读不到时不写入。
        const latest = await refresh(currentRequest)
        if (!latest || currentRequest !== requestId.current) return
        if (!samePermissions(confirmed, latest)) {
          setError(t('高危权限已变化，未执行全部开启。请核对后重新确认。'))
          return
        }
      }
      const next = await bridge.setHighRiskPermissions(update)
      if (currentRequest !== requestId.current) return
      setLoad({ status: 'ready', value: next })
    } catch (failure) {
      if (currentRequest !== requestId.current) return
      setError(confirmed ? t('保存失败，请重试') : t('保存高危操作设置失败：{0}', errorMessage(failure)))
      void refresh(currentRequest)
    } finally {
      if (currentRequest === requestId.current) {
        writing.current = false
        setBusy(false)
      }
    }
  }

  const value = load.status === 'ready' ? load.value : null
  const totalCount = HIGH_RISK_PERMISSION_CATEGORIES.length
  const enabledCount = value === null
    ? 0
    : HIGH_RISK_PERMISSION_CATEGORIES.filter(cat => value.categories[cat]).length

  // 关闭总开关会保留勾选，但不代表这些权限仍在放行。
  const tiers = PERMISSIONS_BY_TIER.map(({ tier, items }) => ({
    tier,
    total: items.length,
    allowed: value?.enabled ? items.filter(item => value.categories[item.id]).length : 0,
  }))

  function requestEnableAll() {
    if (!value || writing.current || pending) return
    setError(null)
    setPending({ enabled: value.enabled, categories: { ...value.categories } })
  }

  const statusChipLabel = load.status === 'loading'
    ? t('读取中')
    : load.status === 'failed'
      ? t('读取失败')
      : !value?.enabled
        ? t('已关闭 · 全部拦截')
        : t('已放行 {0} / {1} 项', enabledCount, totalCount)

  return (
    <section className="settings-section" aria-labelledby="high-risk-permissions">
      <div className="section-title section-title-action">
        <span className="section-icon"><ShieldAlert size={19} /></span>
        <div>
          <h2 id="high-risk-permissions">{t('AI 高危操作控制')}</h2>
          <p>{t('管理 Shizuku 与副屏 Shell 的高危命令及其他设备能力。Root 命令按所选护栏档位处理。')}</p>
        </div>
        <span className={`status-chip ${value?.enabled && enabledCount > 0 ? 'warning' : 'success'}`}>
          {statusChipLabel}
        </span>
      </div>

      {load.status === 'loading' && (
        <p className="settings-note">{t('正在读取高危操作控制设置…')}</p>
      )}

      {error !== null && <p role="alert">{error}</p>}

      {value !== null && (
        <>
          <div className="settings-inline-actions">
            {tiers.map(({ tier, allowed, total }) => (
              <span key={tier} className={`high-risk-tier-badge tier-${tier}`}>
                {t('{0}：已放行 {1} / {2} 项', t(TIER_LABELS[tier]), allowed, total)}
              </span>
            ))}
          </div>
          <label className="toggle-row">
            <span>
              <strong>{t('允许放行高危操作（总开关）')}</strong>
              <small>
                {t('开启后，仅放行勾选的项目。')}
              </small>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-label={t('允许放行高危操作（总开关）')}
              checked={value.enabled}
              disabled={busy}
              onChange={event => {
                // 总开关恢复全部已勾选项也属于一次性放行全部权限。
                if (event.target.checked && enabledCount === totalCount) {
                  requestEnableAll()
                  return
                }
                void applyUpdate({ enabled: event.target.checked })
              }}
            />
          </label>

          <div className="settings-inline-actions">
            <button
              className="button button-secondary compact-button"
              type="button"
              disabled={busy || pending !== null || !value.enabled || enabledCount === totalCount}
              onClick={requestEnableAll}
            >
              {t('全部开启')}
            </button>
            <button
              className="button button-secondary compact-button"
              type="button"
              disabled={busy || !value.enabled || enabledCount === 0}
              onClick={() => { void applyUpdate(allCategories(false)) }}
            >
              {t('全部关闭')}
            </button>
            {busy && <span role="status">{t('保存中…')}</span>}
          </div>

          {pending !== null && (
            <div
              className="inline-alert danger"
              role="alertdialog"
              aria-labelledby={confirmId}
              aria-describedby={`${confirmId}-summary ${confirmId}-tiers ${confirmId}-risk`}
              onKeyDown={event => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  setPending(null)
                }
              }}
            >
              <div>
                <strong id={confirmId}>{t('确认开启全部 {0} 项高危权限？', totalCount)}</strong>
                <span id={`${confirmId}-summary`}>{t('本次新增放行 {0} 项。', totalCount - (value.enabled ? enabledCount : 0))}</span>
                <span id={`${confirmId}-tiers`} className="settings-inline-actions">
                  {tiers.map(({ tier, allowed, total }) => (
                    <span key={tier}>{t('{0}：新增 {1} 项', t(TIER_LABELS[tier]), total - allowed)}</span>
                  ))}
                </span>
                <span id={`${confirmId}-risk`}>{t('放行后，AI 操作可能导致数据丢失、敏感信息泄露或设备无法启动。Root 审批规则不变。')}</span>
              </div>
              <button className="button button-secondary compact-button" type="button" autoFocus onClick={() => setPending(null)}>
                {t('取消')}
              </button>
              <button
                className="button button-danger-quiet compact-button"
                type="button"
                onClick={() => { void applyUpdate(pending.enabled ? allCategories(true) : { enabled: true }, pending) }}
              >
                {t('确认全部开启')}
              </button>
            </div>
          )}

          {HIGH_RISK_CATEGORY_GROUPS.map(group => {
            const groupEnabledCount = group.items.filter(item => value.categories[item.id]).length
            return (
            <div key={group.id} className="high-risk-group" role="group" aria-label={t(group.title)}>
              <div className="high-risk-group-header">
                <h3 className="high-risk-group-title">{t(group.title)}</h3>
                <span className="high-risk-group-count">{t('已开 {0} / {1}', groupEnabledCount, group.items.length)}</span>
              </div>
              <div className="high-risk-item-list">
                {group.items.map(item => {
                  const categoryChecked = value.categories[item.id]
                  return (
                    <label
                      key={item.id}
                      className={`toggle-row high-risk-toggle-row ${!value.enabled ? 'is-master-disabled' : ''}`}
                    >
                      <span>
                        <strong>
                          {t(item.title)}{' '}
                          <span className={`high-risk-tier-badge tier-${item.tier}`}>
                            {t(TIER_LABELS[item.tier])}
                          </span>
                        </strong>
                        <small>{t(item.description)}</small>
                      </span>
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label={t(item.title)}
                        checked={categoryChecked}
                        disabled={busy || !value.enabled}
                        onChange={event => {
                          void applyUpdate({
                            categories: { [item.id]: event.target.checked },
                          })
                        }}
                      />
                    </label>
                  )
                })}
              </div>
            </div>
            )
          })}
        </>
      )}

      {load.status === 'failed' && (
        <p role="alert">
          {t('无法读取高危操作控制设置')}{' '}
          <button
            className="button button-quiet"
            type="button"
            onClick={() => { void refresh() }}
          >
            {t('重试')}
          </button>
        </p>
      )}
    </section>
  )
}

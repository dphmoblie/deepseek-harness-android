package io.deepseekharness.mobile.runtime

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RuntimeTerminalPluginBackupTest {
    @Test
    fun acceptsUserPackagesIncludingOfficialDownloadsButNotRuntimeComponents() {
        assertTrue(RuntimeTerminalPluginBackup.isAllowedUserPackageName("@deepseek-ai/dsh-subagent-codex"))
        assertTrue(RuntimeTerminalPluginBackup.isAllowedUserPackageName("@deepseek-ai/dsh-subagent-claude-code"))
        assertFalse(RuntimeTerminalPluginBackup.isAllowedUserPackageName("@deepseek-ai/dsh-subagent"))
        assertFalse(RuntimeTerminalPluginBackup.isAllowedUserPackageName("@deepseek-ai/dsh-tools"))
        assertTrue(RuntimeTerminalPluginBackup.isAllowedUserPackageName("dshmarket"))
        assertTrue(RuntimeTerminalPluginBackup.isAllowedUserPackageName("@scope/plugin-name"))
        assertFalse(RuntimeTerminalPluginBackup.isAllowedUserPackageName("../escape"))
        assertFalse(RuntimeTerminalPluginBackup.isAllowedUserPackageName("/absolute"))
        assertFalse(RuntimeTerminalPluginBackup.isAllowedUserPackageName("@scope/../escape"))
        assertFalse(RuntimeTerminalPluginBackup.isAllowedUserPackageName("@deepseek-ai/dsh"))
        assertFalse(RuntimeTerminalPluginBackup.isAllowedUserPackageName("@deepseek-harness/dsh-mobile-shizuku"))
        assertFalse(RuntimeTerminalPluginBackup.isAllowedUserPackageName("react"))
    }

    @Test
    fun onlyRestoreSelectedBundlesWithoutActivatingDependenciesOrDisabledPlugins() {
        val codex = "@deepseek-ai/dsh-subagent-codex"
        val claude = "@deepseek-ai/dsh-subagent-claude-code"
        val packages = (1..100).map { "lib-$it" }.toSet() + setOf(claude, codex, "extra", "@openai/codex")
        val active = JSONArray(listOf("@deepseek-ai/dsh-base", "extra", codex, "extra", "missing"))
        val profile = JSONObject().put("dsh", JSONObject().put("profile", JSONObject().put("bundles", active)))
            .put("dependencies", JSONObject().put(claude, "0.2.2-rc.5").put(codex, "0.2.2-rc.5"))
        assertEquals(listOf("extra", codex), RuntimeTerminalPluginBackup.enabledBundles(profile, packages))
        assertTrue(RuntimeTerminalPluginBackup.enabledBundles(JSONObject(), packages).isEmpty())
    }

    @Test
    fun backupDirectoryNameIsStrictlyScoped() {
        assertTrue(RuntimeTerminalPluginBackup.isBackupDirectoryName("terminal-plugin-backup-123e4567-e89b-12d3-a456-426614174000"))
        assertFalse(RuntimeTerminalPluginBackup.isBackupDirectoryName("terminal-plugin-backup-"))
        assertFalse(RuntimeTerminalPluginBackup.isBackupDirectoryName("terminal-plugin-backup-../current"))
        assertFalse(RuntimeTerminalPluginBackup.isBackupDirectoryName("preserve-123e4567-e89b-12d3-a456-426614174000"))
    }

    @Test
    fun recoveryJournalOnlyAcceptsPluginModulePaths() {
        assertTrue(RuntimeTerminalPluginBackup.isModulePath("root/.dsh/profiles/web/node_modules/pkg"))
        assertTrue(RuntimeTerminalPluginBackup.isModulePath("root/.dsh/profiles/node_modules/@scope/pkg"))
        assertFalse(RuntimeTerminalPluginBackup.isModulePath("root/.dsh/profiles/web/package.json"))
        assertFalse(RuntimeTerminalPluginBackup.isModulePath("root/.dsh/profiles/other/file"))
        assertTrue(RuntimeTerminalPluginBackup.isModulePath("root/.dsh/profiles/web/node_modules/.pnpm/pkg"))
        assertFalse(RuntimeTerminalPluginBackup.isModulePath("root/.dsh/profiles/web/package.json"))
        // 0.2.1 的 profiles/node_modules 大量链接指向 rootfs 内的 opt/dsh 运行时依赖；
        // 这些是运行时产物，不是用户插件，必须留在原运行时里。
        assertFalse(RuntimeTerminalPluginBackup.isModulePath("opt/dsh/node_modules/.pnpm/@aws-sdk+core@1/node_modules/@aws-sdk/core"))
        assertFalse(RuntimeTerminalPluginBackup.isModulePath("root/.dsh-mobile/plugin-manager/versions/x/node_modules/pkg"))
    }
}

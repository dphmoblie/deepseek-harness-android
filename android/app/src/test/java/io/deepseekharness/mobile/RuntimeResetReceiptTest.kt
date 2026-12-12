package io.deepseekharness.mobile

import com.getcapacitor.JSObject
import io.deepseekharness.mobile.runtime.RuntimeAutoSnapshotOutcome
import io.deepseekharness.mobile.runtime.RuntimeSessionSnapshotCodes
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class RuntimeResetReceiptTest {
    private fun resetState() = JSObject().put("phase", "not-installed").put("runnerAvailable", false)

    @Test
    fun `未尝试备份时保持旧版状态结构且不记快照审计`() {
        var audits = 0
        val result = resetState().withResetAutoSnapshot(null) { audits++ }

        assertEquals(setOf("phase", "runnerAvailable"), result.keys().asSequence().toSet())
        assertEquals(0, audits)
    }

    @Test
    fun `创建回执与状态平级并保留被淘汰的快照标识`() {
        val id = "snap-1700000001000-ab12cd34"
        val previous = "snap-1700000000000-ab12cd34"
        val outcome = RuntimeAutoSnapshotOutcome.created(id, listOf(previous))
        val audited = mutableListOf<RuntimeAutoSnapshotOutcome>()
        val result = resetState().withResetAutoSnapshot(outcome) { audited += it }

        assertEquals(setOf("phase", "runnerAvailable", "autoSnapshot"), result.keys().asSequence().toSet())
        assertEquals("not-installed", result.getString("phase"))
        assertFalse(result.getBoolean("runnerAvailable"))
        val receipt = result.getJSONObject("autoSnapshot")
        assertEquals(setOf("status", "snapshotId", "evictedIds"), receipt.keys().asSequence().toSet())
        assertEquals("created", receipt.getString("status"))
        assertEquals(id, receipt.getString("snapshotId"))
        assertEquals(previous, receipt.getJSONArray("evictedIds").getString(0))
        assertEquals(listOf(outcome), audited)
    }

    @Test
    fun `跳过和失败保留各自结论且审计异常不影响重置成功`() {
        val outcomes = listOf(
            RuntimeAutoSnapshotOutcome.skipped(RuntimeSessionSnapshotCodes.EMPTY, "没有可备份的会话数据"),
            RuntimeAutoSnapshotOutcome.failed(RuntimeSessionSnapshotCodes.FAILED, "无法生成会话快照"),
        )
        val audited = mutableListOf<RuntimeAutoSnapshotOutcome>()
        for (outcome in outcomes) {
            val result = resetState().withResetAutoSnapshot(outcome) {
                audited += it
                error("模拟诊断统计读取失败")
            }
            assertEquals("not-installed", result.getString("phase"))
            val receipt = result.getJSONObject("autoSnapshot")
            assertEquals(setOf("status", "code", "message"), receipt.keys().asSequence().toSet())
            assertEquals(outcome.status, receipt.getString("status"))
            assertEquals(outcome.code, receipt.getString("code"))
            assertEquals(outcome.message, receipt.getString("message"))
        }
        assertEquals(outcomes, audited)
    }
}

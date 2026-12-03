package io.deepseekharness.mobile.runtime

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class RuntimeGuestIdentityTest {
    @Test
    fun parsesEffectiveUidGidAndSupplementaryGroups() {
        val identity = RuntimeGuestIdentity.parseStatus(
            "Uid:\t10337\t10337\t10337\t10337\n" +
                "Gid:\t10337\t10337\t10337\t10337\n" +
                "Groups:\t1077 1079 3003 9997 20337 50337\n",
            fallbackUid = 1,
        )

        assertEquals(10337, identity.uid)
        assertEquals(10337, identity.gid)
        assertEquals(listOf(1077, 1079, 3003, 9997, 10337, 20337, 50337), identity.allGroups)
    }

    @Test
    fun generatedMapsPreserveUbuntuEntriesAndAddMissingAndroidIds() {
        val identity = RuntimeGuestIdentity.Identity(10337, 10337, listOf(1077, 3003))
        val passwd = RuntimeGuestIdentity.passwdContent(
            "root:x:0:0:root:/root:/bin/bash\nnobody:x:65534:65534:nobody:/nonexistent:/usr/sbin/nologin\n",
            identity,
        )
        val group = RuntimeGuestIdentity.groupContent(
            "root:x:0:\ndaemon:x:1:\n",
            identity,
        )

        assertTrue(passwd.contains("root:x:0:0:root:/root:/bin/bash"))
        assertTrue(passwd.contains("u0_a337:x:10337:10337::/root:/bin/bash"))
        assertTrue(passwd.contains("nobody:x:65534"))
        assertTrue(group.contains("root:x:0:"))
        assertTrue(group.contains("android_gid_10337:x:10337:"))
        assertTrue(group.contains("ext_data_rw:x:1077:"))
        assertTrue(group.contains("inet:x:3003:"))
    }

    @Test
    fun existingNumericEntriesAreNotDuplicated() {
        val identity = RuntimeGuestIdentity.Identity(10337, 10337, listOf(1077))
        val passwd = RuntimeGuestIdentity.passwdContent("existing:x:10337:10337::/root:/bin/sh\n", identity)
        val group = RuntimeGuestIdentity.groupContent("existing:x:1077:\n", identity)

        assertEquals(1, passwd.lines().count { it.split(':').getOrNull(2) == "10337" })
        assertEquals(1, group.lines().count { it.split(':').getOrNull(2) == "1077" })
    }

    @Test
    fun missingStatusFallsBackToProcessUidAndPrimaryGroup() {
        val identity = RuntimeGuestIdentity.parseStatus("", fallbackUid = 10337)

        assertEquals(10337, identity.uid)
        assertEquals(10337, identity.gid)
        assertEquals(listOf(10337), identity.allGroups)
    }
}

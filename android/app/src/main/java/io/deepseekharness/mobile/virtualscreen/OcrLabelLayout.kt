package io.deepseekharness.mobile.virtualscreen

/** 仅处理局部识别中异常宽的横排汉字。普通行、数字和旧版整屏识别仍沿用原来的行与分词。 */
internal object OcrLabelLayout {
    fun wideLabel(line: OcrTextBlock): String? {
        val text = WorkflowOcrMatcher.normalize(line.text).replace(" ", "")
        val box = line.bounds
        return text.takeIf { box.height > 0 && it.length in 2..64 && it.all { c -> c in '\u3400'..'\u9fff' } &&
            box.width >= (it.length + 1) * box.height }
    }

    /**
     * 按实际字符框寻找较大的横向跳跃。部分识别器把空白分摊到相邻字符框：
     * 只有存在像素空隙时才收窄这两个框，不能用字符串长度等分行宽来猜点击点。
     * 证据不足时丢弃可疑合并行，避免把两个按钮之间的空白当成目标。
     */
    fun split(line: OcrTextBlock, text: String, symbols: List<OcrTextBlock>, hasGap: (OcrRect) -> Boolean): List<OcrTextBlock> {
        val box = line.bounds
        val h = box.height
        if (h <= 0 || text.length != symbols.size || symbols.joinToString("") { it.text } != text ||
            symbols.any { it.text.length != 1 || it.bounds.area <= 0 || !box.contains(it.bounds.centerX, it.bounds.centerY) } ||
            symbols.zipWithNext().any { (a, b) -> a.bounds.centerX >= b.bounds.centerX }) return emptyList()
        val groups = mutableListOf<OcrTextBlock>()
        var first = 0
        var left = box.left
        fun add(end: Int, right: Int) {
            groups.add(line.copy(text = text.substring(first, end), bounds = box.copy(left = left, right = right)))
        }
        for (i in 1 until symbols.size) {
            val a = symbols[i - 1].bounds
            val b = symbols[i].bounds
            if (b.centerX - a.centerX < h * 1.8) continue
            val before = minOf(a.right, a.left + h)
            val after = maxOf(b.left, b.right - h)
            if (after - before < h * 0.7 || before <= left || after >= box.right) return emptyList()
            // 用两侧各半个字高覆盖空白被不均匀分摊的情形，但绝不超出原始行框。
            val gap = box.copy(left = maxOf(box.left, before - h / 2), right = minOf(box.right, after + h / 2))
            if (b.left - a.right < h * 0.7 && !hasGap(gap)) return emptyList()
            add(i, before)
            first = i
            left = after
        }
        if (groups.isEmpty()) return emptyList()
        add(text.length, box.right)
        // 一次切分后仍明显过宽，不能拿残余的合并框作点击目标。
        return groups.filter { wideLabel(it) == null }
    }
}

package io.deepseekharness.mobile.launcher

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathBuilder
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.unit.dp

/** 原版 Lucide 线性风格矢量图标集（24×24，1.9dp 圆头描边），不引入额外图标大包。 */
internal object DshIcons {
    private val stroke = SolidColor(Color.Black)

    private fun icon(name: String, block: ImageVector.Builder.() -> Unit): ImageVector =
        ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply(block).build()

    private fun ImageVector.Builder.line(block: PathBuilder.() -> Unit) {
        path(
            stroke = stroke,
            strokeLineWidth = 1.9f,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
            pathBuilder = block,
        )
    }

    val Chat: ImageVector by lazy {
        icon("Chat") {
            line {
                moveTo(21f, 15f)
                curveTo(21f, 16.1f, 20.1f, 17f, 19f, 17f)
                horizontalLineTo(7f)
                lineTo(3f, 21f)
                verticalLineTo(5f)
                curveTo(3f, 3.9f, 3.9f, 3f, 5f, 3f)
                horizontalLineTo(19f)
                curveTo(20.1f, 3f, 21f, 3.9f, 21f, 5f)
                close()
            }
        }
    }

    val Blocks: ImageVector by lazy {
        icon("Blocks") {
            line {
                moveTo(14f, 3f); horizontalLineTo(21f); verticalLineTo(10f); horizontalLineTo(14f); close()
                moveTo(10f, 5f); horizontalLineTo(5f); curveTo(3.9f, 5f, 3f, 5.9f, 3f, 7f)
                verticalLineTo(19f); curveTo(3f, 20.1f, 3.9f, 21f, 5f, 21f)
                horizontalLineTo(17f); curveTo(18.1f, 21f, 19f, 20.1f, 19f, 19f); verticalLineTo(14f)
                moveTo(10f, 14f); horizontalLineTo(19f)
                moveTo(10f, 5f); verticalLineTo(21f)
            }
        }
    }

    val Sliders: ImageVector by lazy {
        icon("Sliders") {
            line {
                moveTo(20f, 7f); horizontalLineTo(11f)
                moveTo(14f, 17f); horizontalLineTo(4f)
                moveTo(7f, 7f); horizontalLineTo(4f)
                moveTo(20f, 17f); horizontalLineTo(17f)
                moveTo(9f, 4f); verticalLineTo(10f)
                moveTo(15f, 14f); verticalLineTo(20f)
            }
        }
    }

    val Key: ImageVector by lazy {
        icon("Key") {
            line {
                moveTo(8f, 15f)
                arcTo(4f, 4f, 0f, true, true, 8.01f, 15f)
                moveTo(11f, 12f); lineTo(20f, 3f)
                moveTo(17f, 6f); lineTo(20f, 9f)
                moveTo(15f, 8f); lineTo(17f, 10f)
            }
        }
    }

    val Palette: ImageVector by lazy {
        icon("Palette") {
            line {
                moveTo(12f, 21f)
                curveTo(7f, 21f, 3f, 17f, 3f, 12f)
                curveTo(3f, 7f, 7f, 3f, 12f, 3f)
                curveTo(17f, 3f, 21f, 6.6f, 21f, 11f)
                curveTo(21f, 13.2f, 19.4f, 14.5f, 17.5f, 14.5f)
                horizontalLineTo(15.8f)
                curveTo(14.7f, 14.5f, 14f, 15.3f, 14f, 16.3f)
                curveTo(14f, 17.5f, 14.7f, 18.4f, 14.7f, 19.3f)
                curveTo(14.7f, 20.3f, 13.7f, 21f, 12f, 21f)
                close()
                moveTo(7.5f, 10.5f); horizontalLineTo(7.6f)
                moveTo(10.5f, 7.5f); horizontalLineTo(10.6f)
                moveTo(15.5f, 7.5f); horizontalLineTo(15.6f)
            }
        }
    }

    val Globe: ImageVector by lazy {
        icon("Globe") {
            line {
                moveTo(12f, 21f)
                arcTo(9f, 9f, 0f, true, true, 12.01f, 21f)
                moveTo(3f, 12f); horizontalLineTo(21f)
                moveTo(12f, 3f); curveTo(14.5f, 5.5f, 15.8f, 8.6f, 15.8f, 12f)
                curveTo(15.8f, 15.4f, 14.5f, 18.5f, 12f, 21f)
                moveTo(12f, 3f); curveTo(9.5f, 5.5f, 8.2f, 8.6f, 8.2f, 12f)
                curveTo(8.2f, 15.4f, 9.5f, 18.5f, 12f, 21f)
            }
        }
    }

    val Terminal: ImageVector by lazy {
        icon("Terminal") {
            line {
                moveTo(4f, 5f); horizontalLineTo(20f); curveTo(20.6f, 5f, 21f, 5.4f, 21f, 6f)
                verticalLineTo(18f); curveTo(21f, 18.6f, 20.6f, 19f, 20f, 19f)
                horizontalLineTo(4f); curveTo(3.4f, 19f, 3f, 18.6f, 3f, 18f)
                verticalLineTo(6f); curveTo(3f, 5.4f, 3.4f, 5f, 4f, 5f); close()
                moveTo(7f, 10f); lineTo(10f, 12.5f); lineTo(7f, 15f)
                moveTo(12.5f, 15f); horizontalLineTo(17f)
            }
        }
    }

    val Folder: ImageVector by lazy {
        icon("Folder") {
            line {
                moveTo(3f, 7f); curveTo(3f, 5.9f, 3.9f, 5f, 5f, 5f)
                horizontalLineTo(9.5f); lineTo(11.5f, 7.5f); horizontalLineTo(19f)
                curveTo(20.1f, 7.5f, 21f, 8.4f, 21f, 9.5f); verticalLineTo(17.5f)
                curveTo(21f, 18.6f, 20.1f, 19.5f, 19f, 19.5f); horizontalLineTo(5f)
                curveTo(3.9f, 19.5f, 3f, 18.6f, 3f, 17.5f); close()
            }
        }
    }

    val Shield: ImageVector by lazy {
        icon("Shield") {
            line {
                moveTo(12f, 3f); lineTo(20f, 6f); verticalLineTo(12f)
                curveTo(20f, 16.5f, 16.6f, 19.8f, 12f, 21f)
                curveTo(7.4f, 19.8f, 4f, 16.5f, 4f, 12f); verticalLineTo(6f); close()
                moveTo(9.5f, 12f); lineTo(11.2f, 13.8f); lineTo(14.8f, 10.2f)
            }
        }
    }

    val ShieldAlert: ImageVector by lazy {
        icon("ShieldAlert") {
            line {
                moveTo(12f, 3f); lineTo(20f, 6f); verticalLineTo(12f)
                curveTo(20f, 16.5f, 16.6f, 19.8f, 12f, 21f)
                curveTo(7.4f, 19.8f, 4f, 16.5f, 4f, 12f); verticalLineTo(6f); close()
                moveTo(12f, 9f); verticalLineTo(13f)
                moveTo(12f, 16f); horizontalLineTo(12.01f)
            }
        }
    }

    val Layers: ImageVector by lazy {
        icon("Layers") {
            line {
                moveTo(12f, 3f); lineTo(21f, 8f); lineTo(12f, 13f); lineTo(3f, 8f); close()
                moveTo(3f, 12.5f); lineTo(12f, 17.5f); lineTo(21f, 12.5f)
                moveTo(3f, 16.5f); lineTo(12f, 21.5f); lineTo(21f, 16.5f)
            }
        }
    }

    val Download: ImageVector by lazy {
        icon("Download") {
            line {
                moveTo(12f, 4f); verticalLineTo(15f)
                moveTo(7.5f, 11f); lineTo(12f, 15.5f); lineTo(16.5f, 11f)
                moveTo(4f, 19f); horizontalLineTo(20f)
            }
        }
    }

    val Archive: ImageVector by lazy {
        icon("Archive") {
            line {
                moveTo(3f, 4f); horizontalLineTo(21f); verticalLineTo(8f); horizontalLineTo(3f); close()
                moveTo(5f, 8f); verticalLineTo(19f); curveTo(5f, 19.6f, 5.4f, 20f, 6f, 20f)
                horizontalLineTo(18f); curveTo(18.6f, 20f, 19f, 19.6f, 19f, 19f); verticalLineTo(8f)
                moveTo(10f, 12.5f); horizontalLineTo(14f)
            }
        }
    }

    val Clean: ImageVector by lazy {
        icon("Clean") {
            line {
                moveTo(4f, 7f); horizontalLineTo(20f)
                moveTo(9f, 4f); horizontalLineTo(15f)
                moveTo(6f, 7f); lineTo(7.2f, 19.5f); curveTo(7.3f, 20.3f, 8f, 21f, 8.8f, 21f)
                horizontalLineTo(15.2f); curveTo(16f, 21f, 16.7f, 20.3f, 16.8f, 19.5f); lineTo(18f, 7f)
                moveTo(10f, 11f); verticalLineTo(17f)
                moveTo(14f, 11f); verticalLineTo(17f)
            }
        }
    }

    val Bug: ImageVector by lazy {
        icon("Bug") {
            line {
                moveTo(8f, 9f); horizontalLineTo(16f); verticalLineTo(15f)
                curveTo(16f, 17.8f, 14.2f, 20f, 12f, 20f)
                curveTo(9.8f, 20f, 8f, 17.8f, 8f, 15f); close()
                moveTo(9.5f, 9f); curveTo(9.5f, 7f, 10.6f, 5.5f, 12f, 5.5f)
                curveTo(13.4f, 5.5f, 14.5f, 7f, 14.5f, 9f)
                moveTo(4f, 13f); horizontalLineTo(8f); moveTo(16f, 13f); horizontalLineTo(20f)
                moveTo(5f, 8f); lineTo(8f, 10f); moveTo(19f, 8f); lineTo(16f, 10f)
                moveTo(5f, 18f); lineTo(8f, 16f); moveTo(19f, 18f); lineTo(16f, 16f)
            }
        }
    }

    val Monitor: ImageVector by lazy {
        icon("Monitor") {
            line {
                moveTo(3f, 5f); horizontalLineTo(21f); verticalLineTo(16f); horizontalLineTo(3f); close()
                moveTo(8f, 20f); horizontalLineTo(16f)
                moveTo(12f, 16f); verticalLineTo(20f)
            }
        }
    }

    val LinkDevice: ImageVector by lazy {
        icon("LinkDevice") {
            line {
                moveTo(9f, 17f); horizontalLineTo(7f); curveTo(4.8f, 17f, 3f, 15.2f, 3f, 13f)
                curveTo(3f, 10.8f, 4.8f, 9f, 7f, 9f); horizontalLineTo(9f)
                moveTo(15f, 9f); horizontalLineTo(17f); curveTo(19.2f, 9f, 21f, 10.8f, 21f, 13f)
                curveTo(21f, 15.2f, 19.2f, 17f, 17f, 17f); horizontalLineTo(15f)
                moveTo(8f, 13f); horizontalLineTo(16f)
            }
        }
    }

    val Workflow: ImageVector by lazy {
        icon("Workflow") {
            line {
                moveTo(4f, 4f); horizontalLineTo(10f); verticalLineTo(10f); horizontalLineTo(4f); close()
                moveTo(14f, 14f); horizontalLineTo(20f); verticalLineTo(20f); horizontalLineTo(14f); close()
                moveTo(10f, 7f); horizontalLineTo(15f); curveTo(16.1f, 7f, 17f, 7.9f, 17f, 9f); verticalLineTo(14f)
            }
        }
    }

    val Document: ImageVector by lazy {
        icon("Document") {
            line {
                moveTo(6f, 3f); horizontalLineTo(14f); lineTo(19f, 8f); verticalLineTo(21f); horizontalLineTo(6f); close()
                moveTo(14f, 3f); verticalLineTo(8f); horizontalLineTo(19f)
                moveTo(9f, 13f); horizontalLineTo(16f)
                moveTo(9f, 17f); horizontalLineTo(14f)
            }
        }
    }

    val Language: ImageVector by lazy {
        icon("Language") {
            line {
                moveTo(4f, 6f); horizontalLineTo(14f)
                moveTo(9f, 4f); verticalLineTo(6f)
                moveTo(12f, 6f); curveTo(11.3f, 10.2f, 8.6f, 13.8f, 4.5f, 15.5f)
                moveTo(6.5f, 9.5f); curveTo(8.2f, 12.2f, 10.6f, 14.3f, 13.5f, 15.5f)
                moveTo(13.5f, 20f); lineTo(17f, 11f); lineTo(20.5f, 20f)
                moveTo(14.8f, 17f); horizontalLineTo(19.2f)
            }
        }
    }

    val Power: ImageVector by lazy {
        icon("Power") {
            line {
                moveTo(12f, 3f); verticalLineTo(11f)
                moveTo(17.2f, 6.8f)
                arcTo(7.5f, 7.5f, 0f, true, true, 6.8f, 6.8f)
            }
        }
    }

    val Search: ImageVector by lazy {
        icon("Search") {
            line {
                moveTo(10.5f, 18f)
                arcTo(7.5f, 7.5f, 0f, true, true, 10.51f, 18f)
                moveTo(16.2f, 16.2f); lineTo(21f, 21f)
            }
        }
    }

    val Filter: ImageVector by lazy {
        icon("Filter") {
            line {
                moveTo(3f, 6f); horizontalLineTo(21f)
                moveTo(6.5f, 12f); horizontalLineTo(17.5f)
                moveTo(10f, 18f); horizontalLineTo(14f)
            }
        }
    }

    val History: ImageVector by lazy {
        icon("History") {
            line {
                moveTo(12f, 21f)
                arcTo(9f, 9f, 0f, true, true, 12.01f, 21f)
                moveTo(12f, 7f); verticalLineTo(12f); lineTo(15.5f, 14f)
            }
        }
    }

    val Bot: ImageVector by lazy {
        icon("Bot") {
            line {
                moveTo(12f, 4f); verticalLineTo(7f)
                moveTo(9f, 4f); horizontalLineTo(15f)
                moveTo(5f, 9f); curveTo(5f, 7.9f, 5.9f, 7f, 7f, 7f); horizontalLineTo(17f)
                curveTo(18.1f, 7f, 19f, 7.9f, 19f, 9f); verticalLineTo(17f)
                curveTo(19f, 18.1f, 18.1f, 19f, 17f, 19f); horizontalLineTo(7f)
                curveTo(5.9f, 19f, 5f, 18.1f, 5f, 17f); close()
                moveTo(2f, 13f); horizontalLineTo(5f)
                moveTo(19f, 13f); horizontalLineTo(22f)
                moveTo(9.5f, 12.5f); verticalLineTo(14f)
                moveTo(14.5f, 12.5f); verticalLineTo(14f)
            }
        }
    }

    val Bell: ImageVector by lazy {
        icon("Bell") {
            line {
                moveTo(6f, 10f); curveTo(6f, 6.7f, 8.7f, 4f, 12f, 4f)
                curveTo(15.3f, 4f, 18f, 6.7f, 18f, 10f); verticalLineTo(15f)
                lineTo(20f, 17f); horizontalLineTo(4f); lineTo(6f, 15f); close()
                moveTo(10f, 19f); curveTo(10f, 20.1f, 10.9f, 21f, 12f, 21f)
                curveTo(13.1f, 21f, 14f, 20.1f, 14f, 19f)
            }
        }
    }

    val Compass: ImageVector by lazy {
        icon("Compass") {
            line {
                moveTo(12f, 21f); arcTo(9f, 9f, 0f, true, true, 12.01f, 21f)
                moveTo(15.5f, 8.5f); lineTo(13.6f, 13.6f); lineTo(8.5f, 15.5f); lineTo(10.4f, 10.4f); close()
            }
        }
    }

    val BookOpen: ImageVector by lazy {
        icon("BookOpen") {
            line {
                moveTo(3f, 5f); horizontalLineTo(8.5f); curveTo(10.4f, 5f, 12f, 6.4f, 12f, 8.2f)
                verticalLineTo(19f); curveTo(12f, 17.6f, 10.6f, 16.5f, 9f, 16.5f); horizontalLineTo(3f); close()
                moveTo(21f, 5f); horizontalLineTo(15.5f); curveTo(13.6f, 5f, 12f, 6.4f, 12f, 8.2f)
                verticalLineTo(19f); curveTo(12f, 17.6f, 13.4f, 16.5f, 15f, 16.5f); horizontalLineTo(21f); close()
            }
        }
    }

    val HelpCircle: ImageVector by lazy {
        icon("HelpCircle") {
            line {
                moveTo(12f, 21f); arcTo(9f, 9f, 0f, true, true, 12.01f, 21f)
                moveTo(9.4f, 9.2f); curveTo(9.8f, 7.8f, 11f, 7f, 12.3f, 7f)
                curveTo(13.9f, 7f, 15f, 8f, 15f, 9.4f)
                curveTo(15f, 10.9f, 13.6f, 11.6f, 12.5f, 12.3f)
                curveTo(12.2f, 12.5f, 12f, 12.9f, 12f, 13.5f)
                moveTo(12f, 16.6f); horizontalLineTo(12.01f)
            }
        }
    }

    val Plus: ImageVector by lazy {
        icon("Plus") {
            line {
                moveTo(12f, 5f); verticalLineTo(19f)
                moveTo(5f, 12f); horizontalLineTo(19f)
            }
        }
    }

    val Refresh: ImageVector by lazy {
        icon("Refresh") {
            line {
                moveTo(20f, 11f); arcTo(8f, 8f, 0f, true, false, 18.2f, 16.5f)
                moveTo(20f, 5f); verticalLineTo(11f); horizontalLineTo(14f)
            }
        }
    }

    val Eye: ImageVector by lazy {
        icon("Eye") {
            line {
                moveTo(2.5f, 12f); curveTo(4.8f, 7.5f, 8.2f, 5.5f, 12f, 5.5f)
                curveTo(15.8f, 5.5f, 19.2f, 7.5f, 21.5f, 12f)
                curveTo(19.2f, 16.5f, 15.8f, 18.5f, 12f, 18.5f)
                curveTo(8.2f, 18.5f, 4.8f, 16.5f, 2.5f, 12f); close()
                moveTo(12f, 14.8f); arcTo(2.8f, 2.8f, 0f, true, true, 12.01f, 14.8f)
            }
        }
    }

    val EyeOff: ImageVector by lazy {
        icon("EyeOff") {
            line {
                moveTo(3f, 3f); lineTo(21f, 21f)
                moveTo(9.8f, 9.8f); curveTo(9.3f, 10.4f, 9f, 11.2f, 9f, 12f)
                curveTo(9f, 13.7f, 10.3f, 15f, 12f, 15f)
                curveTo(12.8f, 15f, 13.6f, 14.7f, 14.2f, 14.2f)
                moveTo(6.3f, 6.7f); curveTo(4.7f, 7.9f, 3.4f, 9.7f, 2.5f, 12f)
                curveTo(4.8f, 16.5f, 8.2f, 18.5f, 12f, 18.5f)
                curveTo(13.8f, 18.5f, 15.5f, 18.1f, 17f, 17.2f)
                moveTo(10.5f, 5.7f); curveTo(11f, 5.6f, 11.5f, 5.5f, 12f, 5.5f)
                curveTo(15.8f, 5.5f, 19.2f, 7.5f, 21.5f, 12f)
                curveTo(20.9f, 13.2f, 20.1f, 14.3f, 19.2f, 15.2f)
            }
        }
    }

    val MoreHorizontal: ImageVector by lazy {
        icon("MoreHorizontal") {
            line {
                moveTo(5f, 12f); horizontalLineTo(5.05f)
                moveTo(12f, 12f); horizontalLineTo(12.05f)
                moveTo(19f, 12f); horizontalLineTo(19.05f)
            }
        }
    }

    val Lock: ImageVector by lazy {
        icon("Lock") {
            line {
                moveTo(6f, 11f); horizontalLineTo(18f); curveTo(19.1f, 11f, 20f, 11.9f, 20f, 13f)
                verticalLineTo(19f); curveTo(20f, 20.1f, 19.1f, 21f, 18f, 21f)
                horizontalLineTo(6f); curveTo(4.9f, 21f, 4f, 20.1f, 4f, 19f)
                verticalLineTo(13f); curveTo(4f, 11.9f, 4.9f, 11f, 6f, 11f); close()
                moveTo(8f, 11f); verticalLineTo(8f); curveTo(8f, 5.8f, 9.8f, 4f, 12f, 4f)
                curveTo(14.2f, 4f, 16f, 5.8f, 16f, 8f); verticalLineTo(11f)
            }
        }
    }

    val LogIn: ImageVector by lazy {
        icon("LogIn") {
            line {
                moveTo(14f, 4f); horizontalLineTo(18f); curveTo(19.1f, 4f, 20f, 4.9f, 20f, 6f)
                verticalLineTo(18f); curveTo(20f, 19.1f, 19.1f, 20f, 18f, 20f); horizontalLineTo(14f)
                moveTo(10f, 8f); lineTo(14f, 12f); lineTo(10f, 16f)
                moveTo(4f, 12f); horizontalLineTo(14f)
            }
        }
    }

    val Rocket: ImageVector by lazy {
        icon("Rocket") {
            line {
                moveTo(12f, 3f); curveTo(15.5f, 5.5f, 17f, 9.5f, 17f, 14f)
                lineTo(12f, 17f); lineTo(7f, 14f); curveTo(7f, 9.5f, 8.5f, 5.5f, 12f, 3f); close()
                moveTo(7f, 14f); lineTo(4f, 17f); lineTo(7f, 17.5f)
                moveTo(17f, 14f); lineTo(20f, 17f); lineTo(17f, 17.5f)
                moveTo(12f, 17f); verticalLineTo(21f)
                moveTo(12f, 10.5f); horizontalLineTo(12.01f)
            }
        }
    }

    val Save: ImageVector by lazy {
        icon("Save") {
            line {
                moveTo(5f, 4f); horizontalLineTo(16f); lineTo(20f, 8f); verticalLineTo(19f)
                curveTo(20f, 19.6f, 19.6f, 20f, 19f, 20f); horizontalLineTo(5f)
                curveTo(4.4f, 20f, 4f, 19.6f, 4f, 19f); verticalLineTo(5f)
                curveTo(4f, 4.4f, 4.4f, 4f, 5f, 4f); close()
                moveTo(8f, 4f); verticalLineTo(9f); horizontalLineTo(15f)
                moveTo(8f, 20f); verticalLineTo(14f); horizontalLineTo(16f); verticalLineTo(20f)
            }
        }
    }

    val Wifi: ImageVector by lazy {
        icon("Wifi") {
            line {
                moveTo(2.5f, 9.5f); curveTo(7.8f, 4.8f, 16.2f, 4.8f, 21.5f, 9.5f)
                moveTo(5.8f, 13f); curveTo(9.3f, 9.8f, 14.7f, 9.8f, 18.2f, 13f)
                moveTo(9.2f, 16.3f); curveTo(10.8f, 14.9f, 13.2f, 14.9f, 14.8f, 16.3f)
                moveTo(12f, 19.2f); horizontalLineTo(12.01f)
            }
        }
    }

    val ExternalLink: ImageVector by lazy {
        icon("ExternalLink") {
            line {
                moveTo(14f, 4f); horizontalLineTo(20f); verticalLineTo(10f)
                moveTo(10f, 14f); lineTo(20f, 4f)
                moveTo(19f, 14f); verticalLineTo(18f); curveTo(19f, 19.1f, 18.1f, 20f, 17f, 20f)
                horizontalLineTo(6f); curveTo(4.9f, 20f, 4f, 19.1f, 4f, 18f)
                verticalLineTo(7f); curveTo(4f, 5.9f, 4.9f, 5f, 6f, 5f); horizontalLineTo(10f)
            }
        }
    }

    val ChevronDown: ImageVector by lazy {
        icon("ChevronDown") {
            line {
                moveTo(6f, 9f); lineTo(12f, 15f); lineTo(18f, 9f)
            }
        }
    }

    val CheckCircle: ImageVector by lazy {
        icon("CheckCircle") {
            line {
                moveTo(12f, 21f); arcTo(9f, 9f, 0f, true, true, 12.01f, 21f)
                moveTo(8.5f, 12.2f); lineTo(10.8f, 14.5f); lineTo(15.6f, 9.7f)
            }
        }
    }

    val AlertTriangle: ImageVector by lazy {
        icon("AlertTriangle") {
            line {
                moveTo(12f, 4f); lineTo(21f, 19f); horizontalLineTo(3f); close()
                moveTo(12f, 10f); verticalLineTo(14f)
                moveTo(12f, 17f); horizontalLineTo(12.01f)
            }
        }
    }

    val ArrowLeft: ImageVector by lazy {
        icon("ArrowLeft") {
            line {
                moveTo(19f, 12f); horizontalLineTo(5f)
                moveTo(11f, 6f); lineTo(5f, 12f); lineTo(11f, 18f)
            }
        }
    }

    val ArrowRight: ImageVector by lazy {
        icon("ArrowRight") {
            line {
                moveTo(5f, 12f); horizontalLineTo(19f)
                moveTo(13f, 6f); lineTo(19f, 12f); lineTo(13f, 18f)
            }
        }
    }

    val Gift: ImageVector by lazy {
        icon("Gift") {
            line {
                moveTo(3f, 8f); horizontalLineTo(21f); verticalLineTo(12f); horizontalLineTo(3f); close()
                moveTo(5f, 12f); verticalLineTo(20f); horizontalLineTo(19f); verticalLineTo(12f)
                moveTo(12f, 8f); verticalLineTo(20f)
                moveTo(12f, 8f); curveTo(12f, 5.5f, 9.5f, 4f, 8f, 5.2f); curveTo(7f, 6f, 7.5f, 8f, 12f, 8f)
                moveTo(12f, 8f); curveTo(12f, 5.5f, 14.5f, 4f, 16f, 5.2f); curveTo(17f, 6f, 16.5f, 8f, 12f, 8f)
            }
        }
    }

    val Undo: ImageVector by lazy {
        icon("Undo") {
            line {
                moveTo(4f, 10f); horizontalLineTo(14f); curveTo(17.3f, 10f, 20f, 12.7f, 20f, 16f)
                curveTo(20f, 17.5f, 19.4f, 18.8f, 18.4f, 19.8f)
                moveTo(8f, 6f); lineTo(4f, 10f); lineTo(8f, 14f)
            }
        }
    }

    val HardDrive: ImageVector by lazy {
        icon("HardDrive") {
            line {
                moveTo(3f, 13f); lineTo(6f, 5f); horizontalLineTo(18f); lineTo(21f, 13f)
                verticalLineTo(18f); curveTo(21f, 19.1f, 20.1f, 20f, 19f, 20f); horizontalLineTo(5f)
                curveTo(3.9f, 20f, 3f, 19.1f, 3f, 18f); close()
                moveTo(3f, 13f); horizontalLineTo(21f)
                moveTo(7f, 16.5f); horizontalLineTo(7.05f)
                moveTo(11f, 16.5f); horizontalLineTo(11.05f)
            }
        }
    }

    val Smartphone: ImageVector by lazy {
        icon("Smartphone") {
            line {
                moveTo(7f, 3f); horizontalLineTo(17f); curveTo(18.1f, 3f, 19f, 3.9f, 19f, 5f)
                verticalLineTo(19f); curveTo(19f, 20.1f, 18.1f, 21f, 17f, 21f); horizontalLineTo(7f)
                curveTo(5.9f, 21f, 5f, 20.1f, 5f, 19f); verticalLineTo(5f); curveTo(5f, 3.9f, 5.9f, 3f, 7f, 3f); close()
                moveTo(12f, 18f); horizontalLineTo(12.01f)
            }
        }
    }

    val Database: ImageVector by lazy {
        icon("Database") {
            line {
                moveTo(5f, 7f); curveTo(5f, 5.3f, 8.1f, 4f, 12f, 4f); curveTo(15.9f, 4f, 19f, 5.3f, 19f, 7f)
                curveTo(19f, 8.7f, 15.9f, 10f, 12f, 10f); curveTo(8.1f, 10f, 5f, 8.7f, 5f, 7f); close()
                moveTo(5f, 7f); verticalLineTo(17f); curveTo(5f, 18.7f, 8.1f, 20f, 12f, 20f)
                curveTo(15.9f, 20f, 19f, 18.7f, 19f, 17f); verticalLineTo(7f)
                moveTo(5f, 12f); curveTo(5f, 13.7f, 8.1f, 15f, 12f, 15f); curveTo(15.9f, 15f, 19f, 13.7f, 19f, 12f)
            }
        }
    }

    val Upload: ImageVector by lazy {
        icon("Upload") {
            line {
                moveTo(12f, 16f); verticalLineTo(5f)
                moveTo(7.5f, 9f); lineTo(12f, 4.5f); lineTo(16.5f, 9f)
                moveTo(4f, 19f); horizontalLineTo(20f)
            }
        }
    }

    val Edit: ImageVector by lazy {
        icon("Edit") {
            line {
                moveTo(15.5f, 4.5f); lineTo(19.5f, 8.5f); lineTo(8.5f, 19.5f); lineTo(4f, 20f); lineTo(4.5f, 15.5f); close()
                moveTo(13.5f, 6.5f); lineTo(17.5f, 10.5f)
            }
        }
    }

    val Share: ImageVector by lazy {
        icon("Share") {
            line {
                moveTo(18f, 8f); arcTo(2.5f, 2.5f, 0f, true, true, 18.01f, 8f)
                moveTo(6f, 14.5f); arcTo(2.5f, 2.5f, 0f, true, true, 6.01f, 14.5f)
                moveTo(18f, 21f); arcTo(2.5f, 2.5f, 0f, true, true, 18.01f, 21f)
                moveTo(8.2f, 13.3f); lineTo(15.8f, 9.2f)
                moveTo(8.2f, 15.7f); lineTo(15.8f, 19.8f)
            }
        }
    }

    val Copy: ImageVector by lazy {
        icon("Copy") {
            line {
                moveTo(9f, 9f); horizontalLineTo(19f); curveTo(20.1f, 9f, 21f, 9.9f, 21f, 11f)
                verticalLineTo(19f); curveTo(21f, 20.1f, 20.1f, 21f, 19f, 21f); horizontalLineTo(9f)
                curveTo(7.9f, 21f, 7f, 20.1f, 7f, 19f); verticalLineTo(11f); curveTo(7f, 9.9f, 7.9f, 9f, 9f, 9f); close()
                moveTo(5f, 15f); horizontalLineTo(4f); curveTo(3.4f, 15f, 3f, 14.6f, 3f, 14f)
                verticalLineTo(5f); curveTo(3f, 3.9f, 3.9f, 3f, 5f, 3f); horizontalLineTo(14f)
                curveTo(14.6f, 3f, 15f, 3.4f, 15f, 4f); verticalLineTo(5f)
            }
        }
    }

    val MessageSquareText: ImageVector by lazy {
        icon("MessageSquareText") {
            line {
                moveTo(21f, 15f); curveTo(21f, 16.1f, 20.1f, 17f, 19f, 17f)
                horizontalLineTo(7f); lineTo(3f, 21f); verticalLineTo(5f)
                curveTo(3f, 3.9f, 3.9f, 3f, 5f, 3f); horizontalLineTo(19f)
                curveTo(20.1f, 3f, 21f, 3.9f, 21f, 5f); close()
                moveTo(8f, 9f); horizontalLineTo(16f)
                moveTo(8f, 13f); horizontalLineTo(13f)
            }
        }
    }

    val Sun: ImageVector by lazy {
        icon("Sun") {
            line {
                moveTo(12f, 16f); arcTo(4f, 4f, 0f, true, true, 12.01f, 16f)
                moveTo(12f, 2.5f); verticalLineTo(4.5f)
                moveTo(12f, 19.5f); verticalLineTo(21.5f)
                moveTo(2.5f, 12f); horizontalLineTo(4.5f)
                moveTo(19.5f, 12f); horizontalLineTo(21.5f)
                moveTo(5.3f, 5.3f); lineTo(6.7f, 6.7f)
                moveTo(17.3f, 17.3f); lineTo(18.7f, 18.7f)
                moveTo(18.7f, 5.3f); lineTo(17.3f, 6.7f)
                moveTo(6.7f, 17.3f); lineTo(5.3f, 18.7f)
            }
        }
    }

    val Moon: ImageVector by lazy {
        icon("Moon") {
            line {
                moveTo(20f, 14.5f); curveTo(18.8f, 15.1f, 17.4f, 15.4f, 16f, 15.4f)
                curveTo(11.6f, 15.4f, 8f, 11.8f, 8f, 7.4f)
                curveTo(8f, 6f, 8.3f, 4.6f, 8.9f, 3.4f)
                curveTo(5.4f, 4.7f, 3f, 8f, 3f, 12f)
                curveTo(3f, 17f, 7f, 21f, 12f, 21f)
                curveTo(16f, 21f, 19.3f, 18.6f, 20f, 14.5f); close()
            }
        }
    }

    val PanelLeft: ImageVector by lazy {
        icon("PanelLeft") {
            line {
                moveTo(3f, 5f); horizontalLineTo(21f); verticalLineTo(19f); horizontalLineTo(3f); close()
                moveTo(9f, 5f); verticalLineTo(19f)
            }
        }
    }

    val PanelRight: ImageVector by lazy {
        icon("PanelRight") {
            line {
                moveTo(3f, 5f); horizontalLineTo(21f); verticalLineTo(19f); horizontalLineTo(3f); close()
                moveTo(15f, 5f); verticalLineTo(19f)
            }
        }
    }

    val ArrowUp: ImageVector by lazy {
        icon("ArrowUp") {
            line {
                moveTo(12f, 19f); verticalLineTo(5f)
                moveTo(6f, 11f); lineTo(12f, 5f); lineTo(18f, 11f)
            }
        }
    }

    val ImageIcon: ImageVector by lazy {
        icon("ImageIcon") {
            line {
                moveTo(4f, 5f); horizontalLineTo(20f); verticalLineTo(19f); horizontalLineTo(4f); close()
                moveTo(9f, 10.5f); arcTo(1.5f, 1.5f, 0f, true, true, 9.01f, 10.5f)
                moveTo(20f, 15.5f); lineTo(15f, 10.5f); lineTo(6f, 19f)
            }
        }
    }

    val XClose: ImageVector by lazy {
        icon("XClose") {
            line {
                moveTo(6f, 6f); lineTo(18f, 18f)
                moveTo(18f, 6f); lineTo(6f, 18f)
            }
        }
    }

    val Check: ImageVector by lazy {
        icon("Check") {
            line {
                moveTo(5f, 12.5f); lineTo(10f, 17.5f); lineTo(19f, 7f)
            }
        }
    }

    val Play: ImageVector by lazy {
        icon("Play") {
            path(fill = stroke) {
                moveTo(7f, 5.2f)
                curveTo(7f, 4.4f, 7.9f, 3.9f, 8.6f, 4.3f)
                lineTo(19.2f, 11.1f)
                curveTo(19.8f, 11.5f, 19.8f, 12.5f, 19.2f, 12.9f)
                lineTo(8.6f, 19.7f)
                curveTo(7.9f, 20.1f, 7f, 19.6f, 7f, 18.8f)
                close()
            }
        }
    }

    val Square: ImageVector by lazy {
        icon("Square") {
            line {
                moveTo(6f, 6f); horizontalLineTo(18f); verticalLineTo(18f); horizontalLineTo(6f); close()
            }
        }
    }

    val RotateCcw: ImageVector by lazy {
        icon("RotateCcw") {
            line {
                moveTo(4f, 12f); arcTo(8f, 8f, 0f, true, false, 6.3f, 6.3f)
                moveTo(4f, 4f); verticalLineTo(9f); horizontalLineTo(9f)
            }
        }
    }

    val Sparkle: ImageVector by lazy {
        icon("Sparkle") {
            path(fill = stroke) {
                moveTo(12f, 2f)
                curveTo(13.1f, 7.6f, 16.4f, 10.9f, 22f, 12f)
                curveTo(16.4f, 13.1f, 13.1f, 16.4f, 12f, 22f)
                curveTo(10.9f, 16.4f, 7.6f, 13.1f, 2f, 12f)
                curveTo(7.6f, 10.9f, 10.9f, 7.6f, 12f, 2f)
                close()
            }
        }
    }
}

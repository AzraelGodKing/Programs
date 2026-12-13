package dev.azrael.grocery.parse

/** The grocery list as plain text for sending in a message. Plain Kotlin so it has tests. */
object ShareList {
    data class Line(val category: Category, val amount: String, val name: String, val note: String?)

    /** Sections in store order, each line as "- 2 cups milk (note)". Empty when there's nothing left. */
    fun text(lines: List<Line>, order: StoreOrder): String {
        if (lines.isEmpty()) return ""
        return buildString {
            append("Grocery list (").append(lines.size).append(if (lines.size == 1) " item)" else " items)")
            lines.groupBy { it.category }.toSortedMap(compareBy { order.rank(it) }).forEach { (category, rows) ->
                append("\n\n").append(order.header(category))
                rows.forEach { l ->
                    append("\n- ")
                    if (l.amount.isNotEmpty()) append(l.amount).append(' ')
                    append(l.name)
                    l.note?.takeIf { it.isNotBlank() }?.let { append(" (").append(it).append(')') }
                }
            }
        }
    }
}

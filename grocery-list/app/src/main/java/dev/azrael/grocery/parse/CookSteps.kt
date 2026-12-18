package dev.azrael.grocery.parse

/** The directions of a saved recipe, one step at a time, for cook mode. Plain Kotlin so it has tests. */
object CookSteps {
    data class Step(
        val text: String,
        /** The sub-heading this step sits under ("Option 2: Rotisserie chicken"), if any. */
        val section: String? = null,
    )

    private val start = Regex(
        "^\\s*(instructions?|directions?|method|steps?|preparation|how to make( it)?)\\b.*$",
        RegexOption.IGNORE_CASE,
    )
    private val stop = Regex(
        "^\\s*(notes?|nutrition|grocery list|shopping list|tips?|storage|ingredients?|dash (notes|swaps|check))\\b.*$",
        RegexOption.IGNORE_CASE,
    )
    private val bullet = Regex("^\\s*(?:[-*•·▢□☐◦✓✔]+|\\d+[.)]|step\\s*\\d+[:.)]?)\\s*", RegexOption.IGNORE_CASE)
    private val markup = Regex("[#*_`]+")

    /** "Option 2: Rotisserie chicken", "For the sauce" and similar sub-headings without a full stop. */
    private val subHeading = Regex("^(option|part|variation|version|for the)\\b[^.!?]*$", RegexOption.IGNORE_CASE)

    /**
     * Steps under the "Directions" / "Instructions" heading, up to the notes or the grocery list.
     * Lines ending in ":" become the section for the steps under them. Empty when there's no heading.
     */
    fun parse(text: String): List<Step> {
        val lines = text.lines()
        val at = lines.indexOfFirst { isHeading(it, start) }
        if (at < 0) return emptyList()
        val steps = mutableListOf<Step>()
        var section: String? = null
        for (raw in lines.drop(at + 1)) {
            if (isHeading(raw, stop)) break
            val line = raw.replace(markup, "").replace(bullet, "").trim()
            if (line.isEmpty()) continue
            if (line.length < 60 && (line.endsWith(":") || subHeading.matches(line))) {
                section = line.trimEnd(':').trim()
                continue
            }
            steps += Step(line, section)
        }
        return steps
    }

    private fun isHeading(line: String, pattern: Regex): Boolean {
        val clean = line.replace(markup, "").trim()
        return clean.length < 40 && pattern.matches(clean)
    }
}

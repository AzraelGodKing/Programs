package dev.azrael.grocery.parse

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CookStepsTest {
    @Test fun stepsUnderDirectionsWithSections() {
        val text = """
            Ingredients
            - 1 block (8 oz) cream cheese
            Directions
            Option 1: Raw chicken
            1. Add the chicken to the crockpot.
            2. Pour in the sauces.
            **Option 2: Rotisserie chicken**
            1. Add the shredded chicken.
            Grocery List
            - [ ] cream cheese
        """.trimIndent()
        val steps = CookSteps.parse(text)
        assertEquals(3, steps.size)
        assertEquals("Add the chicken to the crockpot.", steps[0].text)
        assertEquals("Option 1: Raw chicken", steps[0].section)
        assertEquals("Option 2: Rotisserie chicken", steps[2].section)
    }

    @Test fun noHeadingNoSteps() {
        assertTrue(CookSteps.parse("2 cups milk\n1 egg").isEmpty())
    }
}

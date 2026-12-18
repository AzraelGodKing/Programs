package dev.azrael.grocery.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.azrael.grocery.data.Recipe
import dev.azrael.grocery.parse.CookSteps
import dev.azrael.grocery.parse.ParsedIngredient
import dev.azrael.grocery.parse.formatAmount

/**
 * Cook mode: the ingredients first, then one step at a time in big type, with the screen kept on so it
 * doesn't lock while your hands are busy. The last page offers "Cooked it".
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CookModeScreen(
    recipe: Recipe,
    /** Scaled to the servings picked on the recipe page. */
    ingredients: List<ParsedIngredient>,
    onClose: () -> Unit,
    onCooked: () -> Unit,
) {
    val steps = remember(recipe.text) { CookSteps.parse(recipe.text) }
    // Page 0 is the ingredients; then each step; recipes without a Directions heading show the text.
    val pages = 1 + steps.size.coerceAtLeast(1)
    var page by rememberSaveable(recipe.id) { mutableIntStateOf(0) }

    val view = LocalView.current
    DisposableEffect(view) {
        view.keepScreenOn = true
        onDispose { view.keepScreenOn = false }
    }
    BackHandler { if (page > 0) page-- else onClose() }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(recipe.title, maxLines = 1) },
                navigationIcon = { IconButton(onClick = onClose) { Icon(Icons.Default.Close, "Leave cook mode") } },
            )
        },
        bottomBar = {
            Surface(tonalElevation = 3.dp) {
                Column(Modifier.navigationBarsPadding().padding(16.dp)) {
                    LinearProgressIndicator(
                        progress = { (page + 1f) / pages },
                        modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp),
                    )
                    Row {
                        OutlinedButton(onClick = { page-- }, enabled = page > 0, modifier = Modifier.weight(1f)) { Text("Back") }
                        Spacer(Modifier.width(12.dp))
                        if (page < pages - 1) {
                            Button(onClick = { page++ }, modifier = Modifier.weight(1f)) {
                                Text(if (page == 0) "Start cooking" else "Next step")
                            }
                        } else {
                            Button(onClick = onCooked, modifier = Modifier.weight(1f)) { Text("Done: cooked it") }
                        }
                    }
                }
            }
        },
    ) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).padding(horizontal = 24.dp, vertical = 16.dp).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            when {
                page == 0 -> {
                    Text("You'll need", style = MaterialTheme.typography.headlineSmall)
                    ingredients.forEach { ing ->
                        Text(
                            listOf(formatAmount(ing.quantity, ing.unit), ing.name).filter { it.isNotEmpty() }.joinToString(" ") +
                                (ing.note?.let { ", $it" } ?: ""),
                            style = MaterialTheme.typography.titleMedium,
                        )
                    }
                }
                steps.isEmpty() -> {
                    Text(
                        "This recipe has no Directions heading, so here it is in full.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(recipe.text, style = MaterialTheme.typography.titleMedium)
                }
                else -> {
                    val step = steps[page - 1]
                    Text(
                        "Step $page of ${steps.size}",
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.primary,
                    )
                    step.section?.let {
                        Text(it, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Text(step.text, fontSize = 28.sp, lineHeight = 38.sp, textAlign = TextAlign.Start)
                }
            }
        }
    }
}

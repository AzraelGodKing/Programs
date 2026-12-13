package dev.azrael.grocery.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AddShoppingCart
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Event
import androidx.compose.material.icons.filled.Kitchen
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.PhotoCamera
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.StarBorder
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Surface
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.azrael.grocery.barcode.SodiumLevel
import dev.azrael.grocery.data.CabinetItem
import dev.azrael.grocery.expiry.ExpiryReminders
import dev.azrael.grocery.nutrition.Dash
import dev.azrael.grocery.parse.Expiry
import java.time.LocalDate
import kotlinx.coroutines.launch

/** The Cabinet: what's already at home. Recipe lines that match start unticked on Add recipe. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun CabinetScreen(
    vm: GroceryViewModel,
    onBack: () -> Unit,
    /** Opens the Claude photo scan. Null hides the button (Claude turned off). */
    onScanWithClaude: (() -> Unit)? = null,
    /** Opens the barcode scanner. */
    onScanBarcode: () -> Unit = {},
) {
    val items by vm.cabinet.collectAsStateWithLifecycle()
    val storeOrder by vm.layout.order.collectAsStateWithLifecycle()
    var newName by rememberSaveable { mutableStateOf("") }
    var menuOpen by remember { mutableStateOf(false) }
    var confirmClear by remember { mutableStateOf(false) }
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    var datingId by rememberSaveable { mutableStateOf<Long?>(null) }
    var editingId by rememberSaveable { mutableStateOf<Long?>(null) }
    val context = LocalContext.current
    val notificationPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (!granted) {
            scope.launch {
                snackbar.currentSnackbarData?.dismiss()
                snackbar.showSnackbar("Expiry reminders are off. Turn on notifications in Android settings to get them.")
            }
        }
    }
    val today = LocalDate.now()

    BackHandler(onBack = onBack)

    fun add() {
        val name = newName.trim()
        if (name.isEmpty()) return
        vm.addToCabinetText(name)
        newName = ""
    }

    fun showUndo(message: String, undo: () -> Unit) {
        scope.launch {
            snackbar.currentSnackbarData?.dismiss()
            val result = snackbar.showSnackbar(message, actionLabel = "Undo", withDismissAction = true)
            if (result == SnackbarResult.ActionPerformed) undo()
        }
    }

    val cabinetRow: @Composable (CabinetItem, Modifier) -> Unit = { item, mod ->
        CabinetRow(
            item = item,
            today = today,
            onSetExpiry = { datingId = item.id },
            onEdit = { editingId = item.id },
            onToggleStaple = {
                vm.saveCabinetItem(item, item.quantity, item.unit, !item.staple)
                scope.launch {
                    snackbar.currentSnackbarData?.dismiss()
                    snackbar.showSnackbar(
                        if (item.staple) {
                            "${item.name} is no longer a staple"
                        } else {
                            "${item.name} is a staple: it goes back on the list when it runs low"
                        },
                    )
                }
            },
            onRanOut = {
                vm.cabinetToList(item)
                scope.launch {
                    snackbar.currentSnackbarData?.dismiss()
                    snackbar.showSnackbar("${item.name} added to your grocery list")
                }
            },
            onDelete = {
                vm.removeFromCabinet(item)
                showUndo("Removed ${item.name}") { vm.restoreToCabinet(item) }
            },
            modifier = mod,
        )
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text("Cabinet")
                        val list = items.orEmpty()
                        if (list.isNotEmpty()) {
                            val salty = list.count { it.sodiumLevel == SodiumLevel.HIGH }
                            Text(
                                "${list.size} on hand" + if (salty > 0) " · $salty high sodium" else "",
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                },
                navigationIcon = {
                    IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") }
                },
                actions = {
                    IconButton(onClick = onScanBarcode) { Icon(Icons.Default.QrCodeScanner, "Scan a barcode") }
                    if (onScanWithClaude != null) {
                        IconButton(onClick = onScanWithClaude) { Icon(Icons.Default.PhotoCamera, "Scan a photo") }
                    }
                    Box {
                        IconButton(onClick = { menuOpen = true }) { Icon(Icons.Default.MoreVert, "More") }
                        DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                            DropdownMenuItem(
                                text = { Text("Empty the Cabinet") },
                                onClick = { menuOpen = false; confirmClear = true },
                                enabled = !items.isNullOrEmpty(),
                            )
                        }
                    }
                },
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        val list = items
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(
                top = padding.calculateTopPadding(),
                bottom = padding.calculateBottomPadding() + 24.dp,
            ),
        ) {
            item(key = "add") {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 8.dp, bottom = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OutlinedTextField(
                        value = newName,
                        onValueChange = { newName = it },
                        label = { Text("Add something you have") },
                        placeholder = { Text("8 oz cream cheese") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(
                            capitalization = KeyboardCapitalization.Sentences,
                            imeAction = ImeAction.Done,
                        ),
                        keyboardActions = KeyboardActions(onDone = { add() }),
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(onClick = { add() }, enabled = newName.isNotBlank()) {
                        Icon(Icons.Default.Add, "Add to Cabinet")
                    }
                }
            }
            when {
                list == null -> Unit
                list.isEmpty() -> item(key = "empty") { CabinetEmptyState() }
                else -> {
                    val (soon, notSoon) = list.partition { Expiry.isSoon(it.expiresOn, today) }
                    val (low, rest) = notSoon.partition { it.isLow }
                    if (soon.isNotEmpty()) {
                        stickyHeader(key = "h_soon") { CabinetHeader("Use soon") }
                        items(soon.sortedBy { it.expiresOn }, key = { it.id }) { item -> cabinetRow(item, Modifier.animateItem()) }
                    }
                    if (low.isNotEmpty()) {
                        stickyHeader(key = "h_low") {
                            CabinetHeader("Running low") {
                                TextButton(onClick = {
                                    vm.lowToList { added ->
                                        scope.launch {
                                            snackbar.currentSnackbarData?.dismiss()
                                            snackbar.showSnackbar(
                                                when (added) {
                                                    0 -> "They're already on your grocery list"
                                                    1 -> "1 item added to your grocery list"
                                                    else -> "$added items added to your grocery list"
                                                },
                                            )
                                        }
                                    }
                                }) { Text("Add all to list") }
                            }
                        }
                        items(low, key = { it.id }) { item -> cabinetRow(item, Modifier.animateItem()) }
                    }
                    rest.groupBy { it.categoryEnum }.toSortedMap(compareBy { storeOrder.rank(it) }).forEach { (category, rows) ->
                        stickyHeader(key = "h_${category.name}") { CabinetHeader(category.label) }
                        items(rows, key = { it.id }) { item -> cabinetRow(item, Modifier.animateItem()) }
                    }
                }
            }
        }
    }

    val dating = datingId?.let { id -> items?.firstOrNull { it.id == id } }
    if (dating != null) {
        ExpiryDialog(
            item = dating,
            onDismiss = { datingId = null },
            onSave = { expiresOn ->
                datingId = null
                vm.setExpiry(dating, expiresOn)
                if (expiresOn != null && ExpiryReminders.needsPermission(context) &&
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ) {
                    notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
            },
        )
    }

    val editingItem = editingId?.let { id -> items?.firstOrNull { it.id == id } }
    if (editingItem != null) {
        CabinetItemDialog(
            item = editingItem,
            onDismiss = { editingId = null },
            onSave = { q, u, staple ->
                editingId = null
                vm.saveCabinetItem(editingItem, q, u, staple)
            },
            onSetExpiry = { editingId = null; datingId = editingItem.id },
        )
    }

    if (confirmClear) {
        AlertDialog(
            onDismissRequest = { confirmClear = false },
            title = { Text("Empty the Cabinet?") },
            text = { Text("This removes everything you've marked as on hand. Your grocery list stays as it is.") },
            confirmButton = {
                TextButton(onClick = { confirmClear = false; vm.clearCabinet() }) { Text("Empty") }
            },
            dismissButton = { TextButton(onClick = { confirmClear = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun CabinetHeader(label: String, action: (@Composable () -> Unit)? = null) {
    Surface(color = MaterialTheme.colorScheme.surface, modifier = Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                label,
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier.weight(1f).padding(start = 16.dp, top = 16.dp, bottom = 6.dp),
            )
            action?.invoke()
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CabinetRow(
    item: CabinetItem,
    today: LocalDate,
    onSetExpiry: () -> Unit,
    onEdit: () -> Unit,
    onToggleStaple: () -> Unit,
    onRanOut: () -> Unit,
    onDelete: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val state = rememberSwipeToDismissBoxState()
    LaunchedEffect(state.currentValue) {
        if (state.currentValue == SwipeToDismissBoxValue.EndToStart) onDelete()
    }
    SwipeToDismissBox(
        state = state,
        modifier = modifier,
        enableDismissFromStartToEnd = false,
        backgroundContent = {
            Box(
                Modifier
                    .fillMaxSize()
                    .background(MaterialTheme.colorScheme.errorContainer)
                    .padding(horizontal = 24.dp),
                contentAlignment = Alignment.CenterEnd,
            ) {
                Icon(Icons.Default.Delete, "Delete", tint = MaterialTheme.colorScheme.onErrorContainer)
            }
        },
    ) {
        Surface(color = MaterialTheme.colorScheme.surface) {
            Row(
                modifier = Modifier.fillMaxWidth().clickable(onClick = onEdit).padding(start = 16.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val amount = item.amountLabel
                val hasDetail = item.expiresOn != null || item.sodiumLevel != null || amount.isNotEmpty()
                Column(modifier = Modifier.weight(1f).padding(vertical = if (hasDetail) 8.dp else 14.dp)) {
                    Text(item.name, style = MaterialTheme.typography.bodyLarge)
                    if (amount.isNotEmpty()) {
                        Text(
                            "$amount left" + if (item.isLow) " · running low" else "",
                            style = MaterialTheme.typography.bodySmall,
                            color = if (item.isLow) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    item.expiresOn?.let {
                        Text(
                            Expiry.label(it, today),
                            style = MaterialTheme.typography.bodySmall,
                            color = if (Expiry.isSoon(it, today)) {
                                MaterialTheme.colorScheme.error
                            } else {
                                MaterialTheme.colorScheme.onSurfaceVariant
                            },
                        )
                    }
                    item.sodiumLevel?.let { level ->
                        val amount = item.sodiumMgPerServing?.let { "${Dash.mg(it)} mg per serving" }
                            ?: item.sodiumMgPer100g?.let { "${Dash.mg(it)} mg per 100 g" }
                        Text(
                            listOfNotNull(level.label, amount).joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall,
                            color = when (level) {
                                SodiumLevel.HIGH -> MaterialTheme.colorScheme.error
                                SodiumLevel.MODERATE -> MaterialTheme.colorScheme.onSurfaceVariant
                                SodiumLevel.LOW -> MaterialTheme.colorScheme.primary
                            },
                        )
                    }
                }
                IconButton(onClick = onToggleStaple) {
                    Icon(
                        if (item.staple) Icons.Default.Star else Icons.Default.StarBorder,
                        if (item.staple) "${item.name} is a staple" else "Make ${item.name} a staple",
                        tint = if (item.staple) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                IconButton(onClick = onSetExpiry) {
                    Icon(
                        Icons.Default.Event,
                        if (item.expiresOn == null) "Set expiry date for ${item.name}" else "Change expiry date",
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                IconButton(onClick = onRanOut) {
                    Icon(
                        Icons.Default.AddShoppingCart,
                        "Ran out of ${item.name}: add to grocery list",
                        tint = MaterialTheme.colorScheme.primary,
                    )
                }
            }
        }
    }
}

@Composable
private fun CabinetEmptyState() {
    Column(
        modifier = Modifier.fillMaxWidth().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(
            Icons.Default.Kitchen,
            null,
            modifier = Modifier.size(64.dp),
            tint = MaterialTheme.colorScheme.primary,
        )
        Text(
            "Your Cabinet is empty",
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.padding(top = 16.dp),
        )
        Text(
            "Add what you keep at home, with an amount if you like (\"8 oz cream cheese\"). After shopping, " +
                "confirm what you bought on the list and it lands here. Cooking a recipe takes its amounts off.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = 8.dp),
        )
    }
}

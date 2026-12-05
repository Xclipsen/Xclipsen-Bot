# Lokale Testing-Instanz

Eigener Checkout auf Branch `testing`, eigener Container und eigener Datenordner.

## Start

1. Den separaten Test-Bot-Token als `DISCORD_TOKEN` in `.env` eintragen (Dateirechte 600).
2. `docker compose up -d --build` ausführen.
3. Den Test-Bot auf den gewünschten Discord-Server einladen und dort `/setup` verwenden.

Logs: `docker compose logs -f --tail=100`
Stoppen: `docker compose down`
Checks: `docker compose run --rm --no-deps xclipsen-bot-testing npm run check`

Keine produktiven Daten oder Zugangsdaten wurden kopiert. Optionale API-Schlüssel müssen bei Bedarf in `.env` ergänzt werden. Das Mod-Backend zeigt auf einen inaktiven lokalen Endpunkt; Mod-Link-Synchronisation braucht ein eigenes Test-Backend. Die IRC-Bridge ist deaktiviert; bei Aktivierung liegt ihr Port nur lokal auf 8768. `MOCK_MODE=false` nutzt echte Wahldaten; simulierte Wahlen lassen sich über `/simulate` konfigurieren.

`origin` verweist auf den lokalen Produktions-Checkout. Änderungen können über `git fetch origin` geholt und gezielt übernommen werden.

## Harvest Feast commands

Tests run on Farmhelper (1257088955711619163), preferably in #testing.
`/season` shows current crops and the rotation countdown. `/harvestfeast` also shows upcoming crops.
Both read https://api.eliteskyblock.com/harvest-feast/current without an API key; responses are cached for 60 seconds with an 8-second timeout and a 15-second retry cooldown after errors. Missing, stale or incomplete current crop data is explicitly marked unavailable. Community data can lag behind the game.

Reference: SkyHanni `HarvestFeastManager.kt`, `EliteFeastJson.kt` and `SkyBlockTime.kt` on the beta branch, inspected 2026-09-15. SkyHanni reads four crops from Ted's All Crops menu and optionally shares them with EliteSkyBlock. This implementation uses that read-only API, selects the latest reached rotation, and rejects incomplete rotations instead of displaying an old crop list.

## Admin settings editor

`/setup` now uses native Discord channel, role and user selectors for Mayor Alerts, Event Calendar, Mining Events, Mod Updates, Shitter Permissions and Bot Access. The panel stays open after each selection. Repository URLs are edited in a separate text form. No manual role IDs are needed for these settings.

Server administrators (Manage Server) and existing privileged bot users can grant guild-local bot-manager access to users or roles under **Bot Access**. Delegated managers can configure modules from a different channel, rebuild bot posts, create new target channels and reset individual sections. They cannot grant manager access or administer reaction-role bindings; those remain restricted to server administrators to avoid granting Discord privileges through the bot.

New channels, automatic event-role creation and section resets require an in-panel confirmation. Resetting Mayor Alerts clears the ping role and disables pings; resetting Event Calendar also disables the shared calendar/mayor channel. Channel and role objects are not deleted by resets. Shitter permission reset restores access for everyone without deleting stored entries. Bot Access reset revokes all delegated access. The confirmation describes the affected settings.

The target channel is selected independently of where `/setup` is opened. Personal Send Messages permission in the target is not needed; the bot must have View Channel, Send Messages, Embed Links and Read Message History. Creating channels requires the bot's Manage Channels permission; event-role creation and role panels require the corresponding bot permissions and role hierarchy. Event role panels reject administrative roles and bot-manager roles.

## Role panel ordering

Calendar/mayor and mining setup now build role panels automatically before related bot posts, including after automatic role creation. The initial setup creates event roles if none were configured. Calendar role panels also include the configured mayor ping role. Panels are pinned using Discord's current pin endpoint; missing Pin Messages permission produces a warning without preventing the rest of the setup.

Startup reuses correctly ordered existing panels and pins them if necessary; missing panels or panels below tracked bot posts are rebuilt. Reordering only moves tracked bot messages, with mentions disabled to avoid pinging roles again. Discord cannot insert posts ahead of other users' historical messages.

Mining setting labels include Dwarven Mines or Crystal Hollows so shared event names can be distinguished.

## Complete lists and reaction-role editor

Reaction Roles now opens a dedicated editor with paginated bindings (8 per page), direct message links, role/channel selectors, optional required-role selection and a message-link/emoji form. Create a new pinned panel or bind an existing message. Removing a binding requires selecting it and confirming; member roles and Discord messages remain intact.

Long admin user/role lists and repository lists have a View all page browser. User/role selection adds up to 25 entries at a time; Remove entries removes only the selected entries, preserving the rest. Repository forms similarly add/remove rather than replacing truncated lists. `/reactionrole list` is paginated. Mod status posts link to all current releases; large update notifications include a complete text attachment. Shitter lists and per-player entry selectors have pagination; Full details includes complete reasons and screenshot links.

## Feast crop reminders

Grand Feast and Harvest Feast reminders include confirmed current crops, their expiry and upcoming reported rotations from the same cached source as `/season`. The existing minute reminder check posts a fresh reminder on a changed set of crops. The last announced crop set is persisted per event window, so repeated responses, API outages and restarts do not trigger duplicate pings. When an existing reminder first gains crop data, it is enriched without pinging again. New crop pings use the configured Feast role; no role means a message without a mention.

Event-role panels now share the mayor/calendar channel unconditionally. The separate panel-channel selector was removed. Startup moves an old separately configured panel into the shared channel, pins it and reposts the tracked mayor/calendar status underneath it.

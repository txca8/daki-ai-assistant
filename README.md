# DAKI AI Assistant

DAKI Schule Telegram assistant and Telegram Business assistant, deployed as a Cloudflare Worker.

## Daki Admin Mini App

The `/admin` Mini App now provides separate Owner and Administrator workspaces.

- Owner workspace: users, groups, group command controls, administrator roles and permissions, Owner Telegram Business instructions, bot-only profile and instructions, command catalogue, statistics, logs, backups, and system settings.
- Administrator workspace: sections and commands are filtered by server-verified permissions.
- Telegram Web App `initData` is validated on the Worker before every administrative API action.
- Administrator management enforces role hierarchy and prevents delegated administrators from modifying the primary owner or administrators at an equal/higher rank.

## Bot / Telegram Business separation

- Normal bot `/start` and first-contact welcome use a bot-specific message with `Daki Admin` and `Daki-Schule` buttons.
- Normal bot AI replies do not include the Owner AI pause/resume keyboard.
- Normal bot personality settings and instructions are stored separately in `bot_profile_settings` and `bot_instructions`.
- Group-specific command toggles are stored in `group_command_settings`.
- Telegram Business retains its existing welcome, `SYSTEM_PROMPT`, owner instruction table, conversation routing, and pause/resume keyboard. The `SYSTEM_PROMPT` text is unchanged.

## Database

The Worker creates the additional tables with `CREATE TABLE IF NOT EXISTS` through its existing schema initialization. No existing application tables are renamed or dropped.

## Validation

The edited Worker, command module, and embedded Mini App JavaScript were syntax-checked. Basic Worker route smoke tests and new-table SQL syntax checks passed. No Cloudflare deployment or Telegram configuration change was performed.
Preview build trigger

# DAKI AI Assistant

DAKI Schule Telegram assistant and Telegram Business assistant, deployed as a Cloudflare Worker.

## Daki Admin Mini App

The `/admin` Mini App now provides separate Owner and Administrator workspaces.

- Owner workspace: users, groups, group command controls, administrator roles and permissions, Owner Telegram Business instructions, bot-only profile and instructions, command catalogue, statistics, logs, backups, and system settings.
- Administrator workspace: sections and commands are filtered by server-verified permissions.
- Telegram Web App `initData` is validated on the Worker before every administrative API action.
- Administrator management enforces role hierarchy and prevents delegated administrators from modifying the primary owner or administrators at an equal/higher rank.

## Bot / Telegram Business separation

- Normal bot `/start` and first-contact welcome use a bot-specific message with `Daki Admin` and `Daki-Schule` buttons.
- Normal bot AI replies do not include the Owner AI pause/resume keyboard.
- Normal bot personality settings and instructions are stored separately in `bot_profile_settings` and `bot_instructions`.
- Group-specific command toggles are stored in `group_command_settings`.
- Telegram Business retains its existing welcome, `SYSTEM_PROMPT`, owner instruction table, conversation routing, and pause/resume keyboard. The `SYSTEM_PROMPT` text is unchanged.

## Database

The Worker creates the additional tables with `CREATE TABLE IF NOT EXISTS` through its existing schema initialization. No existing application tables are renamed or dropped.

## Validation

The edited Worker, command module, and embedded Mini App JavaScript were syntax-checked. Basic Worker route smoke tests and new-table SQL syntax checks passed. No Cloudflare deployment or Telegram configuration change was performed.
Preview build trigger

## Bot subscription and Premium Custom Emoji (v3.1.6)

- The Bot subscription gate supports multiple public/private channels and groups. The bot must be an administrator in each required chat so Telegram membership checks are reliable. Private chats can use a supplied invite link or a link created by the bot when it has permission.
- The old single-channel `subscription_channel` / `subscription_url` settings are imported into the new list on first use; they are not deleted.
- Owner-only management is available from **Daki Admin → مركز التواصل → الاشتراك**.
- Premium Custom Emoji packs are imported by their `https://t.me/addemoji/<pack>` links and stored in Bot-only D1 tables. The nine requested pack links are preloaded in the import action; each pack reports success or failure independently.
- Use `[CUSTOM_EMOJI_ID]` in Bot-authored text, captions, welcome text, or broadcast content. Broadcast preview and final delivery preserve Telegram formatting entities and support text, photos, videos, and documents. Inline keyboard button labels remain ordinary text because Telegram does not accept custom-emoji entities for those labels.
- Owner can set separate default custom emoji IDs for release, outage, and recovery announcements. IDs must already exist in the imported library.
- The additive D1 migration is `migrations/0025_bot_subscription_and_custom_emoji.sql`. Bot schema initialization also creates these tables with `CREATE TABLE IF NOT EXISTS`. No existing table or record is deleted.
- All new subscription and emoji logic is Bot-scoped; Telegram Business message handling and its settings are unchanged.

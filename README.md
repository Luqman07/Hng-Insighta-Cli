# Insighta Labs+ — CLI

Globally installable CLI for the Insighta Labs+ Profile Intelligence System.

## Installation

```bash
npm install -g .
```

Or during development:

```bash
npm link
```

## Setup

The CLI connects to the backend at `http://localhost:3000/api/v1` by default. Override with:

```bash
export INSIGHTA_API=https://your-backend-url/api/v1
```

## Auth Flow

1. Run `insighta login` — starts a local HTTP server on port 9876.
2. Browser opens to GitHub OAuth authorization page.
3. After authorization, GitHub redirects to `http://localhost:9876/callback`.
4. The CLI exchanges the code via the backend and receives `access_token` + `refresh_token`.
5. Credentials are saved to `~/.insighta/credentials.json` (mode 0600, directory mode 0700).

## Token Handling

- Access tokens expire in **15 minutes**.
- Before every API call, the CLI decodes the JWT and checks the expiry.
- If the token expires within 60 seconds, it automatically calls `POST /auth/refresh` and saves the new tokens.
- Refresh tokens are valid for **7 days** and are rotated on every use.

## Commands

### Authentication

```bash
insighta login          # Authenticate via GitHub OAuth
insighta logout         # Log out and clear stored credentials
insighta whoami         # Show current logged-in user and role
```

### Profiles

```bash
# List profiles (with optional filters)
insighta profiles list
insighta profiles list --gender female --min-age 20 --max-age 35
insighta profiles list --age-group adult --country NG
insighta profiles list --sort-by age --order desc --page 2 --limit 20

# Natural language search
insighta profiles search "young females from nigeria"
insighta profiles search "adults above 30 in egypt"

# Create a profile
insighta profiles add "John"

# Get a profile by ID
insighta profiles get <id>

# Delete a profile (admin only)
insighta profiles delete <id>

# Export all profiles as CSV (admin only)
insighta profiles export
insighta profiles export -o my_export.csv
```

### Filter options for `profiles list`

| Flag | Description |
|---|---|
| `--gender` | Filter by gender (`male` / `female`) |
| `--age-group` | Filter by age group (`child`, `teenager`, `adult`, `senior`) |
| `--country` | Filter by ISO country code (e.g. `NG`, `US`) |
| `--min-age` | Minimum age |
| `--max-age` | Maximum age |
| `--sort-by` | Sort field: `age`, `created_at`, `gender_probability` |
| `--order` | Sort direction: `asc` or `desc` |
| `--page` | Page number (default: 1) |
| `--limit` | Results per page (default: 10, max: 50) |

## Credentials File

Stored at `~/.insighta/credentials.json`:

```json
{
  "access_token": "<jwt>",
  "refresh_token": "<jwt>",
  "user": {
    "id": "...",
    "username": "Luqman07",
    "role": "admin"
  }
}
```

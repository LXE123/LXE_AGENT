# Manage user MCP servers

## Check status

Run `agent-cli mcp list` to connect to every enabled user-configured server and
print its state, tools, errors and sign-in command. It exits with status 1 if an
enabled server fails to connect or a configuration error is found. Invalid entries
are reported without hiding valid servers. `list --json` returns `{ servers, errors }`;
each server includes its source, exposure, state, tool names and any actual error.

Each run creates temporary connections and closes them afterward, whether run
through `exec` or in a terminal. This checks connectivity without replacing a
chat's connections. Desktop-injected services such as `scheduler` and `browser` are not part
of this check.

## Sign in and out

For a server marked `needs sign-in` (`needs-auth` in JSON), run its sign-in command when the user requests
login, for example:

```sh
agent-cli mcp login team-skills
```

Use the configured server name, including hyphens, rather than its tool namespace
(`mcp__team_skills`). `login` checks the connection using saved credentials when
available. If browser authorization is needed, it prints the authorization URL
and attempts to open it; the user can open the URL manually. If the command is
still running, use `wait` with its `exec_id` to collect the final result.

Report progress from the command's output. A successful final result means the
temporary connection was verified and tools were discovered. If credentials were saved
but reconnection failed, report both facts and retry the same login command to
use those credentials. Preserve the actual returned error: a network failure
alone does not establish that sign-in is needed. Fixed API keys or Authorization
headers may need updating in the configuration instead.

`login` always creates a fresh connection, verifies it and closes it, including
when run through `exec`. It does not reuse or replace a chat connection.
`--timeout <seconds>` sets the OAuth timeout (default: 300; any positive number).
In an interactive terminal, you can paste the final redirect URL if the browser
cannot reach the machine running the command.

`agent-cli mcp logout <name>` deletes the saved client registration and OAuth tokens while
keeping the server configuration. It does not revoke provider access, end the
browser's login session or remove fixed HTTP headers.

## Add and remove servers

Add or replace a user configuration:

```sh
agent-cli mcp add docs --url https://example.com/mcp --bearer-token-env-var DOCS_TOKEN
agent-cli mcp add files --cwd /path/to/workspace -- node /path/to/mcp-server.js
agent-cli mcp add catalog --shared --url https://example.com/catalog/mcp
```

`add` saves the definition without starting it. `agent-cli mcp remove <name>`
removes the definition but keeps saved OAuth credentials. The desktop also
provides **Capabilities → MCP services → Add service**. Run
`agent-cli mcp --help` or a subcommand with `--help` for options.

The LXE desktop ensures its `team-skills` preset exists at startup and restores its
transport, URL and description. Existing enabled state and other options are preserved; to keep
it off, disable it in desktop settings. Removing it lasts until the next desktop
startup. It is stored in the user configuration, so all MCP commands can use it.
If that configuration is malformed or conflicts with the preset, the file is left
unchanged; the desktop logs the error and starts without the preset.

OAuth uses dynamic client registration (DCR). For a pre-registered application,
set `--oauth-client-id` and, if needed, `--oauth-client-secret`; the secret can
reference an environment variable such as `${CLIENT_SECRET}`.
`--oauth-callback-port` fixes the local callback port; `--oauth-client-name` sets
the application name used for DCR. CIMD and project-level configuration are not supported.

DCR registration is saved before browser approval, independently of tokens, and
survives cancellation. Later sign-ins reuse it and its callback port when available.
A changed callback URL or authorization server requires a new registration.
To apply a changed client name, log out first. The registration is stored with
OAuth tokens in `config/mcp-auth.json` under the LXE data root.

## Configuration scope

Configuration and OAuth credentials are shared by all workspaces using the same
LXE data root (`LXE_DATA_ROOT`). Use the
same data root in an independent terminal to manage the same servers and credentials.
Configuration changes apply before each chat's next model call and on the next
standalone command. A chat awaiting sign-in also checks for updated credentials
before its next model call.

Each chat gets its own connection by default (`"shared": false`). For a service
that can handle calls from different chats, pass `--shared` to `agent-cli mcp add <name>` or set
`"shared": true` in its server definition. This works for both `stdio` and
`streamable-http`. Within one running host, chats then reuse one subprocess or
HTTP MCP session. Each chat still controls tool visibility and supplies its own
call metadata. The built-in `imagegen` and `videogen` services share their stdio
connections. The desktop app provides `scheduler` and `browser` over separate
shared Host MCP channels on its existing JSON-RPC connection to agentcli.
Each chat can only address its own sidebar tabs. By default, desktop and Feishu
chats share browser logins across all workspaces. Users can instead keep logins
separate per chat or share them within each workspace until the app quits.
See [sidebar browser settings](../../../docs/desktop/file-preview.md#保留登录状态).

A shared stdio server starts in the LXE data root when `cwd` is omitted. A
relative `cwd` resolves from that root. Isolated stdio servers resolve it from
the chat workspace. Absolute paths work in either mode.

The first chat that connects starts the shared server. Concurrent chats wait for
that same startup. The connection stays warm after the last chat exits, with no
idle timeout. The host closes it when the service is disabled or removed, sharing
is turned off, connection settings change, or the host shuts down. An explicit
reconnect replaces it. A closed transport or rejected OAuth grant disconnects
the chats using it.

Commands report results, sign-in progress and actual errors. When local logging is
enabled, connection-stage diagnostics go to
`<workspace>/.lxeagent/logs/runtime/<date>/mcp-cli.log` instead of filling the
command output. The workspace comes from `LXE_WORKSPACE_ROOT`, or the current
directory in a standalone terminal when that variable is unset.

# Security policy

## Supported versions

Security fixes go into the latest release only. Update to the latest release before you report.

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Report it privately through GitHub: on the repository's **Security** tab, choose **Report a vulnerability**, or open <https://github.com/ThomasBirkmaier/ReqSeq/security/advisories/new> directly. Describe what you found, how to reproduce it, and which version and operating system you use.

You get an answer within 14 days. When the report is confirmed, the fix goes into the next release, and the advisory is published with it. Reporters are credited in the advisory unless they ask not to be.

## Scope

ReqSeq is an offline tool: it opens no connections to other machines, and it reads Git but never writes to it. Of particular interest are reports where ReqSeq reads or writes files outside its workspace and the folders the user names, where its local web server or the desktop app can be reached by other users or machines, or where a workspace file makes it run code.

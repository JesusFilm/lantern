# Hosted GitHub access for the changelog

Accepted 27 November 2026.

Private drafting context and Issues permission extended by [ADR 0027](0027-private-changelog-context.md) on 9 December 2026.

Use a dedicated GitHub App installed on all repositories in the JesusFilm organization. Grant read-only Pull requests and Metadata permissions. The hosted server issues short-lived installation tokens, keeps them in memory, and uses them for weekly discovery and publication-time verification. A personal token would couple the service to one person's access and rotation. The existing local GitHub integration is tied to a development member and department.

Use separate app registrations and private keys for staging and production. Seal each environment's `CHANGELOG_GITHUB_PRIVATE_KEY` on its Railway web service. Sealing prevents the release preflight from retrieving the key through the Railway CLI and prevents Railway from copying it into PR previews. Exclude the App ID and installation ID from previews as well. Rotate each key in its own environment before revoking the old key.

Lantern keeps its source-build pipeline and trusts Railway's builder, which can receive sealed values. Keep the key out of the Dockerfile, build commands, build context, image, client configuration and source control. The running server reads `CHANGELOG_GITHUB_PRIVATE_KEY` from its environment at startup.

Every active member with the changelog flag can discover matching PR titles and URLs across the organization, including private repositories, using a self-entered username. Lantern resolves membership and authorship from the session. Published titles are readable by the entry's department. Opening a private PR still requires the viewer's own GitHub access.

Each server process keeps a three-minute discovery cache for its App installation. Members searching the same week share search pages, PR details and commit contributor logins. Lantern filters those records for each member's username and time zone. Concurrent reads share pending requests, and discovery and publication share a four-request concurrency limit and GitHub's rate-limit cooldown. Partial searches retain usable matches. Publication always verifies selected links with a fresh GitHub lookup.

[Changelog requirements](https://github.com/JesusFilm/lantern/issues/254)

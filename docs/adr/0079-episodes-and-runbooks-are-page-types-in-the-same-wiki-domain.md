# Episodes and runbooks are page types in the same wiki domain

AfterAgent filed the agent's session experience as entity and concept pages next to documentation, so recall read it back as fact. We decided Episode and Runbook become first-class page types with their own directories (`episodes/`, `runbooks/`) inside the same wiki domain as entities and concepts, not a separate domain per kind. A workspace in Locked Scope may write to exactly one domain, its Bound Wiki, so a separate "episodes" domain would be unwritable from a bound workspace without redefining scope. A directory is also the one kind signal that already reaches the model on every `wiki_search` hit, because the result's `path` is returned.

## Considered Options

- A tag or section inside the existing directories — rejected: tags and frontmatter reach the model only on a full page read, so search hits would hide the kind.
- A separate wiki domain per kind — rejected: unwritable under Locked Scope, and it splits one project's knowledge across wikis.
- A store outside the wiki, in the style of a Task File — rejected: it loses search, wikilinks and the wiki UI, and a Task File is overwritten in place rather than accumulated.

## Consequences

Adding a page type touches the `PageType` union, the type-to-directory map, the scaffold and index template, the `wiki_create_page` section enum, AfterAgent's extract choices, the UI icon and label maps, and the directory-keyed lint checks. Existing domains gain the new directories lazily on first write, and existing pages are not migrated.

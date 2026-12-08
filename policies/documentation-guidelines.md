# Documentation Guidelines

## Documentation Goals

- Keep documentation easy to locate and update.
- Separate steady-state truth from change proposals and workflow records.
- Update documentation in the same change set as the implementation whenever the documented truth changes.

## Default Documentation Layout

- `docs/product/`: whole-product truth and top-level feature inventory
- `docs/domains/`: stable product-area truth shared by multiple features
- `docs/features/`: one concrete capability or feature specification
- `docs/architecture/`: technical design, contracts, and cross-cutting decisions
- `nomadworks/scrs/`: SCRs and their delivery trees; `nomadworks/tasks/`: standalone task trees. They preserve change history; the product and architecture docs describe current behavior.

## Update Expectations

Update the relevant documentation when work changes:

- product behavior, terminology, or feature inventory
- architecture, interfaces, or technical invariants
- feature specifications or acceptance criteria
- documentation ownership, naming, or structure conventions

## Trace a change back to its source

The author of the downstream artifact maintains both ends of each relationship. Link the files that actually informed the change; do not imply an SCR existed if the discussion led straight to a task or feature spec.

| Relationship | In the downstream file | In the source file |
| --- | --- | --- |
| Discussion → task, SCR, or feature spec | **Source discussion:** link to the summary | **Led to:** link to each resulting artifact |
| SCR → task | Associate the task with its originating SCR | Use the recorded relationship, not a separate child list |
| SCR or task → feature spec update | In the spec’s decision history, link the relevant work and discussion | Attach the spec path to the work item |

Use work tools to add repository-relative references to YAML items. Link back to their stable paths from the relevant Markdown docs. Closing or reopening work does not move it.

## Default Ownership

- Business Analyst: product, domain, and feature truth from the product perspective
- Technical Architect: architecture truth and technical design documentation
- Product Manager: verifies documentation closure during workflow execution
- Developer / Tech Lead / QA: contribute technical accuracy when implementation changes documented truth

## Default Repository Matrix

- Product overview: `docs/product/PRODUCT_OVERVIEW.md`
- Features list: `docs/product/FEATURES_LIST.md`
- Architecture: `docs/architecture/TECHNICAL_ARCHITECTURE.md`
- Feature specification: `docs/features/<feature>/SPECIFICATION.md`
- CodeMap updates: relevant `codemap.yml` files for changed code areas

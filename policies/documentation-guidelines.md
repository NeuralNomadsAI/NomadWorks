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
- `docs/scrs/`: proposed and approved changes, not steady-state truth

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
| SCR → task | **Implements:** link to the SCR | **Implemented by:** link to each implementing task |
| SCR or task → feature spec update | In **Decision history**, say what changed and link the relevant SCR, task, and source discussion when known | **Specifies** or **Updates:** link to the feature spec |

For example, an SCR in `docs/scrs/` can cite `[DISCUSSION-002: smoother lyrics](../../tasks/discussions/DISCUSSION-002-smoother-lyrics.md)`. In that summary, add `Led to: [SCR-007: lyric treatment](../../docs/scrs/SCR-007-lyric-treatment.md)`. Use actual filenames and paths relative to the document containing each link. Append new decisions and sources without replacing earlier ones.

Apply this when creating or changing related artifacts. When archiving a task, update incoming links to its new location and recheck its outgoing relative links. Existing projects do not need a retrospective backfill.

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

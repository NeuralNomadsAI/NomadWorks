# Testing Guidelines

## Test Levels

1. Unit tests verify isolated logic, functions, and classes.
2. Integration tests verify interactions between multiple modules or external services.
3. End-to-end tests verify real user or system flows through the product.
4. Manual verification is allowed for visual or interaction checks that cannot be automated effectively.

## Verification Policy

- Delivery sign-off requires passing automated tests, with no expected skips or tolerated failures. A retest commissioned to record actual behavior must preserve a failing observation rather than silently fixing or suppressing it.
- Tests should live close to the code they verify unless the repository uses a clearly defined alternative structure.
- Every `technical` task must produce evidence for its requested outcome. On a report-only retest, distinguish completing the check from the product passing it.
- Verification artifacts should map back to the task's numbered acceptance criteria.
- Run the relevant regression coverage before handing implementation back for technical review.

## Evidence Defaults

By default, implementation evidence should include:

- a short summary of what was verified
- command output or logs for relevant automated checks
- screenshots for UI changes or visual reviews

Keep raw evidence in `evidence/` beside the assigned item's YAML path returned by the work tools. Record the observed outcome and repository-relative artifact path on the item. Commit the work record, not the ignored attachments.

## Non-Implementation Outputs

- `investigation` tasks should produce findings, reproduction notes, useful logs, and a recommended next step.
- `spec` tasks should produce SCR or documentation updates that define the accepted change and its impact.

# Testing Strategy

We adhere to a strict test pyramid strategy to ensure 100% reliability.

## Test Levels
1. **Unit Tests:** Focus on isolated logic, functions, and classes.
2. **Integration Tests:** Verify interactions between multiple modules or external services.
3. **E2E (End-to-End) Tests:** Simulate real user journeys through the entire system.
4. **Manual Verification:** Required for visual UI components that cannot be easily automated.

## Policies
- **Delivery pass rate:** All automated tests must pass for release sign-off, with no expected skips. For a standalone retest, preserve evidence of the actual result.
- **Feature-First Placement:** Tests must be placed alongside the code they test (e.g., `src/features/auth/tests/`).
- **Technical Evidence Collection:** Save logs and screenshots in `evidence/` beside the assigned record (use the path returned by the work tools). Keep the findings and evidence references in the committed implementation or verification records.
- **Acceptance Criteria Coverage:** Evidence must map back to the task's numbered acceptance criteria so technical reviewers can confirm which requirement each artifact verifies.
- **Regression:** A full regression suite must be run by the Developer before handing over for technical review.
- **QA Output Contract:** QA handoffs should state the test strategy used, the results observed, the AC coverage achieved, any documentation impact, open risks, and the recommended next step.
- **Investigation Outputs:** `investigation` tasks should produce findings, reproduction notes, logs when useful, and a recommended next step rather than pretending to be implementation tests.
- **Spec Outputs:** `spec` tasks should produce SCR and documentation updates that capture the accepted change definition and its product/architecture impact.

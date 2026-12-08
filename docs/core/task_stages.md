## Task stages

- **`todo → pre_task_sync → ready`:** Enter sync when the readiness roundtable starts. Before `ready`, the published summary is linked and any blocking questions are resolved. For complex implementation, the SCR is approved and the agreed design is recorded in `technical_plan` on the task or relevant subtask.
- **`ready → in_progress → in_verification`:** Implementation follows the agreed plan. Verification starts when the change and its implementation report are available.
- **`in_verification → post_task_sync → awaiting_acceptance`:** Enter post-task sync when review of the verification evidence starts. Acceptance review requires a linked sync outcome and passing evidence for the criteria. Failed or unverified criteria return to implementation or verification.
- **`awaiting_acceptance → done`:** Acceptance is a PMA decision. A recommendation, roundtable summary, or idle child session does not close the task.
- **Blocked or reopened work:** A blocker names the impediment and next owner. Resume at the saved stage; reopen the same ID when correcting previously closed work.

# Full Team Mode

Full team mode enables the complete NomadWorks Collective.

## Available Agents

- `product_manager` (PMA)
- `workflow_runner`
- `business_analyst` (BA)
- `technical_architect`
- `tech_lead`
- `developer`
- `qa_engineer`
- `ui_ux_designer`

## Supported Work

- `tiny`
- `standard`
- `complex`

## Full Team Task Flow

```text
User request
  -> PMA classifies task and track
  -> BA + Tech Lead refine or review specification
  -> For standard work, PMA orchestrates specialist handoffs directly
  -> For complex work, PMA launches Workflow Runner with native subagent
  -> Architect decomposes structural work into slices when needed
  -> Developer / QA / UI-UX contribute by specialty
  -> PMA reviews recorded specialist results and any runner recommendation
  -> PMA checks documentation closure
  -> Commit and record closure
```

## Full Team Responsibilities

- **PMA:** orchestration, routing, final closure
- **Workflow Runner:** native specialist delegation and a closure recommendation recorded on the delegated task
- **BA:** product truth and acceptance criteria
- **Technical Architect:** architecture and decomposition
- **Tech Lead:** technical leadership and behavioral verification
- **Developer / QA / UI-UX:** specialist execution and review

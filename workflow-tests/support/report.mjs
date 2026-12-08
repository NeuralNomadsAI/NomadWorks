import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";

function files(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter(f => f.isFile()).map(f => f.name).sort() : [];
}

// Report only local, recorded evidence. No provider call is needed, including
// when startup or a checkpoint fails before the first work item exists.
export function writeWorkflowReport({ artifacts, name, model, passed, error, stage, reply }) {
  const result = passed ? "PASS" : "FAIL";
  const header = `${result}: ${name}`;
  const lines = [`# ${header}`, "", `Model: ${model}`, `Last stage: ${stage}`, ""];
  const terminal = [header, `Last stage: ${stage}`];
  if (error) {
    const message = error.cause?.message ?? error.message;
    lines.push(`Failure: ${message}`, "");
    terminal.push(`Failure: ${message}`);
  }
  if (reply) lines.push("## Latest recorded PMA reply", "", reply, "");
  const project = path.join(artifacts, "project");
  for (const kind of ["scrs", "tasks", "subtasks"]) {
    const dir = path.join(project, "work", kind);
    for (const name of files(dir).filter(f => f.endsWith(".yaml"))) {
      const source = `project/work/${kind}/${name}`;
      try {
        const item = YAML.parse(fs.readFileSync(path.join(artifacts, source), "utf8"));
        lines.push(`## [${item.id}](${source}) — ${item.title} (${item.status})`, "");
        terminal.push(`${item.id}: ${item.title} (${item.status})`);
        for (const entry of [...item.implementation_reports, ...item.verification, ...item.visual_reviews]) {
          const finding = `${entry.author}${entry.verdict ? ` (${entry.verdict})` : ""}: ${entry.summary ?? entry.finding}`;
          lines.push(finding, "");
          if (entry.evidence) lines.push(`Evidence: ${entry.evidence}`, "");
          const brief = finding.replace(/\s+/g, " ");
          terminal.push(`  ${brief.length > 220 ? `${brief.slice(0, 220)}…` : brief}`);
        }
        for (const ref of item.references) lines.push(`- [${ref.label || ref.path}](<project/${ref.path}>)`);
        lines.push("");
      } catch (cause) {
        lines.push(`Could not read [${name}](${source}): ${cause.message}`, "");
      }
    }
  }
  for (const dir of ["project/tasks/discussions", "project/tasks/discussions/roundtables", "outputs"]) {
    const entries = files(path.join(artifacts, dir));
    for (const file of entries) {
      lines.push(`- [${file}](<${dir}/${file}>)`);
      terminal.push(`  ${path.join(artifacts, dir, file)}`);
    }
  }
  const report = path.join(artifacts, "report.md");
  fs.writeFileSync(report, `${lines.join("\n")}\n`);
  console.info(`\n${terminal.join("\n")}\nFull workflow report: ${report}`);
}

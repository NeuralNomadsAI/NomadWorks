import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { localIds, publishedSummaries, workPath } from "../../src/work-layout.js";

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
  for (const kind of ["scr", "task", "subtask"]) {
    for (const id of localIds(project, kind)) {
      const source = `project/${workPath(id)}`;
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
        lines.push(`Could not read [${id}](${source}): ${cause.message}`, "");
      }
    }
  }
  const summaries = ["product-owner", "roundtables"].flatMap(type =>
    Array.from(publishedSummaries(project, type), file => `project/${file}`));
  for (const relative of [...summaries, ...files(path.join(artifacts, "outputs")).map(file => `outputs/${file}`)]) {
    lines.push(`- [${path.basename(relative)}](<${relative}>)`);
    terminal.push(`  ${path.join(artifacts, relative)}`);
  }
  const report = path.join(artifacts, "report.md");
  fs.writeFileSync(report, `${lines.join("\n")}\n`);
  console.info(`\n${terminal.join("\n")}\nFull workflow report: ${report}`);
}

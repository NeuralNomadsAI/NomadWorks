const [command, ...entries] = process.argv.slice(2);
if (command !== "list") {
  process.stderr.write("Usage: node src/cli.js list [entry ...]\n");
  process.exitCode = 1;
} else {
  for (const entry of entries) console.log(entry);
}

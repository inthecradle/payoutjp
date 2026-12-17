import { isAbsolute, resolve } from "node:path";
import { isPayoutJpError, PayoutJpInputError } from "@payoutjp/core";
import { Command, CommanderError, Option } from "commander";
import { z } from "zod";
import { resolveBankProfile } from "./artifacts.js";
import { runAuditCommand } from "./audit-command.js";
import { failOnThresholdValues, resolveCliConfig } from "./config.js";
import { formatSafeError } from "./diagnostics.js";
import { exitCodeForReport } from "./exit-code.js";
import { CliInputError, type InputSource, inputEncodingValues, writeReport } from "./io.js";
import { baseSafetyNotice } from "./notices.js";
import { renderJsonReport } from "./renderers/json.js";
import { renderTextReport } from "./renderers/text.js";
import { diagnose, initialize, installedProfiles, registryStatus } from "./setup-commands.js";
import { runValidateCommand } from "./validate-command.js";
import { version } from "./version.js";

interface WritableTarget {
  write(value: string): unknown;
}

/** Runtime boundaries that callers may replace for deterministic embedding and tests. */
export interface RunCliOptions {
  readonly cwd?: string;
  readonly stdin?: InputSource;
  readonly stdout?: WritableTarget;
  readonly stderr?: WritableTarget;
}

const GlobalOptionsSchema = z.strictObject({
  config: z.string().min(1).optional(),
  format: z.enum(["text", "json"]),
  output: z.string().min(1).optional(),
  failOn: z.enum(failOnThresholdValues).optional(),
  profile: z.string().min(1).optional(),
  experimental: z.boolean(),
  quiet: z.boolean(),
  locale: z.enum(["en", "ja"]),
});

const ValidateOptionsSchema = GlobalOptionsSchema.extend({
  rail: z.literal("bank_transfer").optional(),
});

const AuditOptionsSchema = GlobalOptionsSchema.extend({
  rail: z.literal("bank_transfer").optional(),
  inputFormat: z.enum(["json", "csv"]).optional(),
  encoding: z.enum(inputEncodingValues),
  mapping: z.string().min(1).optional(),
  idPolicy: z.enum(["generated", "input"]),
  overwriteReport: z.boolean(),
});

const ProfilesListOptionsSchema = GlobalOptionsSchema.extend({
  all: z.boolean(),
  rail: z.literal("bank_transfer").optional(),
});

const RegistryStatusOptionsSchema = GlobalOptionsSchema.extend({
  json: z.boolean(),
});

const InitOptionsSchema = GlobalOptionsSchema.extend({
  directory: z.string().min(1),
  template: z.literal("bank-csv"),
});

function resolvePath(cwd: string, path: string): string {
  return isAbsolute(path) ? resolve(path) : resolve(cwd, path);
}

function parseCommandOptions<T>(command: Command, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(command.optsWithGlobals());
  if (!parsed.success) {
    throw new PayoutJpInputError();
  }
  return parsed.data;
}

function createCliProgram(stdout: WritableTarget, stderr: WritableTarget): Command {
  const program = new Command();
  program
    .name("payoutjp")
    .description("Local deterministic validation for Japanese payout destinations")
    .version(version)
    .option("--config <path>", "use an explicit config file")
    .addOption(
      new Option("--format <format>", "report format").choices(["text", "json"]).default("text"),
    )
    .option("--output <path>", "write the report to a file")
    .addOption(
      new Option("--fail-on <threshold>", "finding failure threshold").choices([
        ...failOnThresholdValues,
      ]),
    )
    .option("--profile <id[@version]>", "select a compatibility Profile")
    .option("--experimental", "permit an experimental Profile", false)
    .addOption(
      new Option("--locale <locale>", "human diagnostic language")
        .choices(["en", "ja"])
        .default("en"),
    )
    .option("--quiet", "suppress non-report informational output", false)
    .addHelpText("after", `\nSafety: ${baseSafetyNotice}\n`)
    .configureOutput({
      writeOut: (value) => stdout.write(value),
      writeErr: (value) => stderr.write(value),
      outputError: (_value, write) => write("PJP_INPUT_INVALID: Invalid command arguments.\n"),
    })
    .exitOverride();

  program
    .command("validate")
    .description("validate one Bank destination from JSON")
    .argument("<input>", "path to a UTF-8 JSON destination or request")
    .addOption(new Option("--rail <rail>", "destination rail").choices(["bank_transfer"]))
    .action(() => undefined);

  program
    .command("audit")
    .description("audit a Bank JSON batch or CSV (UTF-8 / CP932)")
    .argument("<input>", "path, or - for stdin")
    .addOption(new Option("--rail <rail>", "destination rail").choices(["bank_transfer"]))
    .addOption(new Option("--input-format <format>", "required for stdin").choices(["json", "csv"]))
    .addOption(
      new Option("--encoding <encoding>", "CSV input character encoding")
        .choices([...inputEncodingValues])
        .default("utf8"),
    )
    .option("--mapping <path>", "explicit CSV columns and account type mapping")
    .addOption(
      new Option("--id-policy <policy>", "input IDs must be non-sensitive metadata")
        .choices(["generated", "input"])
        .default("generated"),
    )
    .option("--overwrite-report", "explicitly replace an existing audit report", false);

  const profiles = program
    .command("profiles")
    .description("inspect locally installed Bank Profiles");
  profiles
    .command("list")
    .option("--all", "include deprecated or retired Profiles", false)
    .addOption(new Option("--rail <rail>", "Profile rail").choices(["bank_transfer"]));
  profiles.command("show").argument("<selector>");

  program
    .command("registry")
    .description("inspect local Registry integrity")
    .command("status")
    .option("--json", "print JSON", false);

  program.command("doctor").description("diagnose local configuration without changing it");

  program
    .command("init")
    .description("create synthetic CSV samples in a new directory")
    .requiredOption("--directory <directory>", "new sample directory")
    .addOption(
      new Option("--template <template>", "sample template")
        .choices(["bank-csv"])
        .default("bank-csv"),
    );

  return program;
}

/** Executes the CLI without calling process.exit, returning the documented exit code. */
export async function runCli(
  argv: readonly string[],
  options: RunCliOptions = {},
): Promise<number> {
  const cwd = options.cwd ?? process.cwd();
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const program = createCliProgram(stdout, stderr);
  let resultCode = 0;
  let diagnosticPath = "command";

  async function loadConfig<T extends z.infer<typeof GlobalOptionsSchema>>(
    command: Command,
    schema: z.ZodType<T>,
  ) {
    const cli = parseCommandOptions(command, schema);
    const config = await resolveCliConfig({
      cwd,
      ...(cli.config === undefined ? {} : { explicitPath: cli.config }),
    });
    return { cli, config };
  }

  async function emit(
    rendered: string,
    output: string | undefined,
    protectedPaths: readonly string[] = [],
    overwrite = false,
  ) {
    if (output === undefined) {
      stdout.write(rendered);
    } else {
      await writeReport(resolvePath(cwd, output), rendered, protectedPaths, overwrite);
    }
  }

  program.commands
    .find((entry) => entry.name() === "validate")
    ?.action(async (inputPath: string, _local: unknown, executing: Command) => {
      diagnosticPath = "input";
      const { cli, config } = await loadConfig(executing, ValidateOptionsSchema);
      const path = inputPath === "-" ? "-" : resolvePath(cwd, inputPath);
      const source = inputPath === "-" ? (options.stdin ?? process.stdin) : undefined;
      const report = await runValidateCommand({
        inputPath: path,
        ...(source ? { source } : {}),
        ...(cli.profile === undefined ? {} : { profileSelector: cli.profile }),
        experimental: cli.experimental,
        config,
      });
      const rendered =
        cli.format === "json"
          ? renderJsonReport(report)
          : renderTextReport(report, { locale: cli.locale });
      const protectedPaths = [
        path,
        ...(config.configPath ? [config.configPath] : []),
        ...config.profilePaths,
        ...config.registryPaths,
      ].filter((entry) => entry !== "-");
      await emit(rendered, cli.output, protectedPaths, true);
      resultCode = exitCodeForReport(report, cli.failOn ?? config.failOn);
    });

  program.commands
    .find((entry) => entry.name() === "audit")
    ?.action(async (inputPath: string, _local: unknown, executing: Command) => {
      diagnosticPath = "input";
      const { cli, config } = await loadConfig(executing, AuditOptionsSchema);
      const path = inputPath === "-" ? "-" : resolvePath(cwd, inputPath);
      const mapping = cli.mapping === undefined ? undefined : resolvePath(cwd, cli.mapping);
      const source = inputPath === "-" ? (options.stdin ?? process.stdin) : undefined;
      const inferred = path.toLowerCase().endsWith(".csv")
        ? "csv"
        : path.toLowerCase().endsWith(".json")
          ? "json"
          : undefined;
      if (cli.inputFormat === undefined && inferred === undefined) {
        throw new CliInputError("input_format_required");
      }
      const report = await runAuditCommand({
        path,
        format: cli.inputFormat ?? inferred ?? "json",
        encoding: cli.encoding,
        ...(source ? { source } : {}),
        ...(cli.profile ? { selector: cli.profile } : {}),
        ...(mapping ? { mapping } : {}),
        idPolicy: cli.idPolicy,
        experimental: cli.experimental,
        config,
      });
      const rendered =
        cli.format === "json"
          ? renderJsonReport(report)
          : renderTextReport(report, { locale: cli.locale, maxFindings: 100 });
      const protectedPaths = [
        path,
        ...(config.configPath ? [config.configPath] : []),
        ...(mapping ? [mapping] : []),
        ...config.profilePaths,
        ...config.registryPaths,
      ].filter((entry) => entry !== "-");
      await emit(rendered, cli.output, protectedPaths, cli.overwriteReport);
      resultCode = exitCodeForReport(report, cli.failOn ?? config.failOn);
    });

  const profiles = program.commands.find((entry) => entry.name() === "profiles");
  profiles?.commands
    .find((entry) => entry.name() === "list")
    ?.action(async (_local: unknown, command: Command) => {
      const { cli, config } = await loadConfig(command, ProfilesListOptionsSchema);
      const data = (await installedProfiles(config, true)).filter(
        (profile) => cli.all || !["deprecated", "retired"].includes(profile.status),
      );
      await emit(
        `${JSON.stringify(
          data.map((profile) => ({
            id: profile.id,
            version: profile.version,
            status: profile.status,
            rail: profile.rail,
          })),
          null,
          2,
        )}\n`,
        cli.output,
        [config.configPath ?? "", ...config.profilePaths, ...config.registryPaths],
      );
    });

  profiles?.commands
    .find((entry) => entry.name() === "show")
    ?.action(async (selector: string, _local: unknown, command: Command) => {
      const { cli, config } = await loadConfig(command, GlobalOptionsSchema);
      const profile = await resolveBankProfile(selector, config.profilePaths, true, true);
      await emit(`${JSON.stringify(profile, null, 2)}\n`, cli.output, [
        config.configPath ?? "",
        ...config.profilePaths,
        ...config.registryPaths,
      ]);
    });

  program.commands
    .find((entry) => entry.name() === "registry")
    ?.commands[0]?.action(async (_local: unknown, command: Command) => {
      const { cli, config } = await loadConfig(command, RegistryStatusOptionsSchema);
      const diagnosis = await diagnose(config, cli.experimental);
      await emit(
        `${JSON.stringify({ registries: await registryStatus(config), profiles: diagnosis.profiles, notice: diagnosis.notice }, null, 2)}\n`,
        cli.output,
        [config.configPath ?? "", ...config.profilePaths, ...config.registryPaths],
      );
    });

  program.commands
    .find((entry) => entry.name() === "doctor")
    ?.action(async (_local: unknown, command: Command) => {
      const { cli, config } = await loadConfig(command, GlobalOptionsSchema);
      await emit(
        `${JSON.stringify(await diagnose(config, cli.experimental), null, 2)}\n`,
        cli.output,
        [config.configPath ?? "", ...config.profilePaths, ...config.registryPaths],
      );
    });

  program.commands
    .find((entry) => entry.name() === "init")
    ?.action(async (_local: unknown, command: Command) => {
      const cli = parseCommandOptions(command, InitOptionsSchema);
      if (cli.output) throw new CliInputError("init_options");
      stdout.write(
        `${JSON.stringify(await initialize(resolvePath(cwd, cli.directory)), null, 2)}\n`,
      );
    });

  if (argv.length === 0) {
    stderr.write(formatSafeError(new PayoutJpInputError(), diagnosticPath, "en"));
    return 2;
  }

  try {
    await program.parseAsync([...argv], { from: "user" });
    return resultCode;
  } catch (error) {
    if (error instanceof CommanderError) {
      if (error.exitCode === 0) {
        return 0;
      }
      stderr.write(
        'Path: "command"\nRemediation: Review payoutjp --help and correct the command arguments.\n',
      );
      return 2;
    }
    if (isPayoutJpError(error)) {
      const locale = program.opts().locale === "ja" ? "ja" : "en";
      stderr.write(formatSafeError(error, diagnosticPath, locale));
      return error.exitCode;
    }
    stderr.write(
      `PJP_INTERNAL_INVARIANT: Internal validation invariant failed\nPath: ${JSON.stringify(diagnosticPath)}\nRemediation: Report this deterministic internal failure without including raw input.\n`,
    );
    return 3;
  }
}

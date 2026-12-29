import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { realpath } from "node:fs/promises";
import {
  AggregateId,
  ToolEgressLaunchId,
  decodeThreadId,
  type ThreadId,
  type ThreadWithCheckout,
  type ProviderDriverKind,
} from "@octant/contracts";
import { Schema } from "effect";
import type { CommandCredentialBinding } from "@octant/contracts/command-credentials";
import type { NativeHarnessComposition } from "../harness/nativeHarnessComposition";
import type { ToolEgressRules } from "../harness/nativeHarnessEgressRules";
import type { ToolEgressProxyEndpointRequest } from "../harness/nativeHarnessEgressProxy";
import { proxiedLaunchEnvironment } from "../process/proxiedNetworkEgress";
import { confinedCommandCredentialProcess } from "./confinedCommandCredentialProcess";
import type { CommandCredentialContext } from "./commandCredentialBindings";
import type { PreparedCredentialCommand } from "./commandCredentialExecution";
import { acquireSandboxCommand, registerSandboxCleanup } from "../process/sandboxRuntimePolicy";

/** Ordinary Code policy and egress are additional to one-use credential consent. */
export function createCommandCredentialPreparation(options: {
  readonly readThread: (id: ThreadId) => ThreadWithCheckout | undefined;
  readonly providerKind: (thread: ThreadWithCheckout) => ProviderDriverKind | undefined;
  readonly ordinary: Pick<NativeHarnessComposition, "prepareCheckoutCommand">;
  readonly egress: Pick<ToolEgressRules, "startLaunch">;
  readonly endpoint: ToolEgressProxyEndpointRequest | undefined;
  readonly fullAccessProcess: PreparedCredentialCommand["process"];
  readonly temporaryDirectory: string;
  readonly receiptDirectory: string;
  readonly uuid: () => string;
}) {
  const decodeEgressAggregateId = Schema.decodeUnknownSync(AggregateId);
  const decodeEgressLaunchId = Schema.decodeUnknownSync(ToolEgressLaunchId);
  return async ({
    binding,
    context,
    recipientIdentity,
    signal,
  }: {
    readonly binding: CommandCredentialBinding;
    readonly context: CommandCredentialContext;
    readonly recipientIdentity: string;
    readonly signal: AbortSignal;
  }): Promise<
    | { readonly status: "admitted"; readonly command: PreparedCredentialCommand }
    | { readonly status: "refused" }
  > => {
    const thread = options.readThread(decodeThreadId(context.threadId));
    if (thread === undefined || !context.current() || signal.aborted) return { status: "refused" };
    // Quoting is solely for the existing policy/reviewer; this text is never executed.
    const commandText = [binding.definition.executable, ...binding.definition.args]
      .map((argument) => `'${argument.replaceAll("'", "'\\''")}'`)
      .join(" ");
    const policy = await options.ordinary.prepareCheckoutCommand({
      thread,
      checkoutRoot: context.root,
      windowId: context.windowId,
      command: commandText,
      signal,
    });
    if (policy.status === "refused") return { status: "refused" };
    let sandbox: ReturnType<typeof acquireSandboxCommand> | undefined;
    try {
      const provider = options.providerKind(thread);
      sandbox =
        provider === undefined
          ? undefined
          : acquireSandboxCommand({
              threadId: context.threadId,
              projectId: context.projectId,
              root: context.root,
              mode: THREAD_ROUTE.checkout,
              provider,
            });
    } catch {
      policy.finish({ started: false });
      return { status: "refused" };
    }
    if (sandbox?.status !== "admitted") {
      policy.finish({ started: false });
      return { status: "refused" };
    }
    const selection = sandbox.turn.selection;
    let live: Awaited<ReturnType<typeof options.egress.startLaunch>> | undefined;
    let leaveNetwork: (() => void) | undefined;
    let finished: Promise<boolean> | undefined;
    const finish: PreparedCredentialCommand["finish"] = (result) =>
      (finished ??= (async () => {
        let networkRecorded = true;
        if (live?.status === "listening") {
          try {
            networkRecorded = (await live.launch.finish()).status === "summarized";
          } catch {
            networkRecorded = false;
          }
        }
        let policyRecorded = false;
        try {
          policyRecorded = policy.finish(result) !== "unavailable";
        } catch {
          policyRecorded = false;
        }
        leaveNetwork?.();
        try {
          await sandbox.turn.end();
        } catch {
          return false;
        }
        return networkRecorded && policyRecorded;
      })());
    try {
      if (!context.current() || !sandbox.turn.current() || signal.aborted) {
        await finish({ started: false });
        return { status: "refused" };
      }
      if (
        context.executionPolicy === "full-access" &&
        selection === undefined &&
        sandbox.turn.strict !== true
      )
        return {
          status: "admitted",
          command: {
            mode: "full-access",
            process: options.fullAccessProcess,
            environment: {},
            admitStart: () => sandbox.turn.current() && context.current() && policy.admitStart(),
            finish,
          },
        };
      if (options.endpoint === undefined) {
        await finish({ started: false });
        return { status: "refused" };
      }
      live = await options.egress.startLaunch({
        launch: {
          launchId: decodeEgressLaunchId(options.uuid()),
          threadId: decodeEgressAggregateId(context.threadId),
          projectId: decodeEgressAggregateId(context.projectId),
          toolCallId: policy.callId,
        },
        endpoint: options.endpoint,
        confirmed: policy.confirmedHosts,
      });
      if (live.status === "refused") {
        await finish({ started: false });
        return { status: "refused" };
      }
      const network = live.launch;
      leaveNetwork = registerSandboxCleanup(selection, async () => {
        await network.finish();
      });
      const proxy = live.launch.proxy;
      const proxyUrl = proxiedLaunchEnvironment(proxy.endpoint, proxy.token).HTTP_PROXY;
      if (proxyUrl === undefined) {
        await finish({ started: false });
        return { status: "refused" };
      }
      const confined = confinedCommandCredentialProcess({
        binding,
        recipientIdentity,
        checkoutRoot: await realpath(context.root),
        networkEgress: { kind: "proxied", endpoint: proxy.endpoint },
        proxyUrl,
        temporaryDirectory: options.temporaryDirectory,
        receiptDirectory: options.receiptDirectory,
        ...(selection === undefined ? {} : { sandboxPolicy: selection }),
      });
      return {
        status: "admitted",
        command: {
          mode: "confined",
          process: confined.process,
          environment: confined.environment,
          admitStart: () => sandbox.turn.current() && context.current() && policy.admitStart(),
          finish,
        },
      };
    } catch {
      await finish({ started: false });
      return { status: "refused" };
    }
  };
}

import { Schema } from "effect";
import {
  CloudMachineDescription,
  CloudMachineRecipe,
  CloudMachineSshEndpoint,
} from "@octant/contracts/cloud-machines";

export const CLOUD_MACHINE_WORKER_PROTOCOL = "cloud-machine-worker/1" as const;
export const CLOUD_MACHINE_WORKER_REQUEST_BYTES = 262_144;
export const CLOUD_MACHINE_WORKER_MESSAGE_BYTES = 8 * 1_048_576;
export const CLOUD_MACHINE_WORKER_MAX_HTTPS_CALLS = 64;

const shortText = Schema.String.pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(256)));
const detailText = Schema.String.pipe(Schema.check(Schema.isMaxLength(1024)));
const sshPublicKeyLine = Schema.String.pipe(
  Schema.check(Schema.isMinLength(1), Schema.isMaxLength(4_096)),
);
const base64Text = (maxChars: number) =>
  Schema.String.pipe(
    Schema.check(Schema.isMaxLength(maxChars)),
    Schema.check(
      Schema.isPattern(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
    ),
  );

const CredentialHandleSchema = Schema.Struct({
  handleId: shortText,
});

const TargetRefusalSchema = Schema.Literals([
  "credential-refused",
  "recipe-refused",
  "quota-exceeded",
  "wrong-state",
]);

const CreatedMachineDescriptionSchema = Schema.Struct({
  ...CloudMachineDescription.fields,
  endpoint: CloudMachineSshEndpoint,
});

export const CloudMachineWorkerCreateResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("created"),
    machine: CreatedMachineDescriptionSchema,
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: TargetRefusalSchema,
    detail: detailText,
  }),
]);
export type CloudMachineWorkerCreateResult = typeof CloudMachineWorkerCreateResult.Type;

export const CloudMachineWorkerActResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("accepted"),
    machine: CloudMachineDescription,
  }),
  Schema.Struct({ status: Schema.Literal("missing") }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: TargetRefusalSchema,
    detail: detailText,
  }),
]);
export type CloudMachineWorkerActResult = typeof CloudMachineWorkerActResult.Type;

export const CloudMachineWorkerRequest = Schema.Union([
  Schema.Struct({
    protocol: Schema.Literal(CLOUD_MACHINE_WORKER_PROTOCOL),
    act: Schema.Literal("create"),
    name: shortText,
    recipe: CloudMachineRecipe,
    credential: CredentialHandleSchema,
    sshPublicKey: Schema.optionalKey(sshPublicKeyLine),
  }),
  Schema.Struct({
    protocol: Schema.Literal(CLOUD_MACHINE_WORKER_PROTOCOL),
    act: Schema.Literals(["describe", "suspend", "resume", "destroy"]),
    providerMachineId: shortText,
    credential: CredentialHandleSchema,
    sshPublicKey: Schema.optionalKey(sshPublicKeyLine),
  }),
]);
export type CloudMachineWorkerRequest = typeof CloudMachineWorkerRequest.Type;

const WorkerHttpsCredentialSchema = Schema.Struct({
  handle: CredentialHandleSchema,
  header: Schema.String.pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(64))),
  scheme: Schema.optionalKey(Schema.Literal("Bearer")),
});

export const CloudMachineWorkerMessage = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("https-request"),
    id: Schema.Int.pipe(
      Schema.check(Schema.isBetween({ minimum: 1, maximum: CLOUD_MACHINE_WORKER_MAX_HTTPS_CALLS })),
    ),
    method: Schema.Literals(["GET", "POST", "PUT", "PATCH", "DELETE"]),
    url: Schema.String.pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(4_096))),
    headers: Schema.optionalKey(
      Schema.Record(
        Schema.String.pipe(Schema.check(Schema.isMaxLength(64))),
        Schema.String.pipe(Schema.check(Schema.isMaxLength(4_096))),
      ),
    ),
    // 1 MiB request body encoded as base64 fits inside 1,398,104 characters.
    bodyBase64: Schema.optionalKey(base64Text(1_400_000)),
    credential: Schema.optionalKey(WorkerHttpsCredentialSchema),
    maxResponseBytes: Schema.Int.pipe(
      Schema.check(Schema.isBetween({ minimum: 0, maximum: 4 * 1_048_576 })),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("https-cancel"),
    id: Schema.Int.pipe(
      Schema.check(Schema.isBetween({ minimum: 1, maximum: CLOUD_MACHINE_WORKER_MAX_HTTPS_CALLS })),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("create-result"),
    result: CloudMachineWorkerCreateResult,
  }),
  Schema.Struct({
    kind: Schema.Literal("act-result"),
    result: CloudMachineWorkerActResult,
  }),
  Schema.Struct({ kind: Schema.Literal("failed") }),
]);
export type CloudMachineWorkerMessage = typeof CloudMachineWorkerMessage.Type;

export type CloudMachineWorkerHttpsResponse = {
  readonly kind: "https-response";
  readonly id: number;
  readonly result:
    | {
        readonly status: "answered";
        readonly httpStatus: number;
        readonly headers: Readonly<Record<string, string>>;
        readonly bodyBase64: string;
      }
    | {
        readonly status: "refused";
        readonly reason:
          | "host-not-declared"
          | "credential-not-permitted"
          | "credential-missing"
          | "request-too-large"
          | "request-invalid";
      }
    | {
        readonly status: "failed";
        readonly reason: "unreachable" | "timed-out" | "redirected" | "response-too-large";
      }
    | { readonly status: "cancelled" };
};

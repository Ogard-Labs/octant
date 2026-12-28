import { useCallback, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../ui/Text";
import { ThemeSwitch } from "../ui/ThemeSwitch";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  describeVideoOffer,
  imageOfferModelChoices,
  videoOfferChoices,
} from "@octant/client-runtime/service-offer-choices";
import {
  createMobileServiceOfferClient,
  type ServiceOfferClient,
} from "@octant/client-runtime/service-offer-client";
import {
  decodeImageGenerationScopeId,
  decodeServiceOffer,
  type ServiceOffer,
  type ServiceOfferDecision,
  type ServiceOfferEnvelope,
  type ServiceOfferEnvelopes,
  type VideoClipOptions,
} from "@octant/contracts";
import { useTheme } from "../../design-system";
import { ApprovalDecisionButtons } from "../approvals/ApprovalDecisionButtons";
import { MOBILE_COPY } from "../copy";
import { useAskFollow } from "../runtime/hostNotices";
import { usePolledResource } from "../runtime/usePolledResource";
import { decideWithConfirmation, type BiometricAuthenticator } from "../security/BiometricGate";
import { createExpoBiometricAuthenticator } from "../security/expoBiometricAuthenticator";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { ModelPickerSheet } from "../ui/ModelPickerSheet";
import { AskCard, AskCardHead, AskWell } from "./AskCard";
import { AskSlot } from "./AskSlot";
import { t, tNumber, tShared } from "../language/translate";

type MobileServiceOffer = Exclude<ServiceOffer, { readonly kind: "repo-lesson" }>;

export function ServiceOfferCard(props: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly threadKind: ServiceOffer["threadKind"];
  readonly inProject: boolean;
  readonly authenticator?: BiometricAuthenticator;
}) {
  const { transport, threadId, threadKind, inProject, authenticator } = props;
  const client = useMemo(() => createMobileServiceOfferClient(transport), [transport]);
  const load = useCallback(
    () => client.offers({ threadKind, scopeId: decodeImageGenerationScopeId(threadId) }),
    [client, threadKind, threadId],
  );
  const resource = usePolledResource(load, {
    intervalMs: 2_000,
    follow: useAskFollow(transport.hostId),
  });
  const listed = resource.value?.offers;
  const offers = useMemo(() => shownOffers(listed ?? []), [listed]);
  if (offers.length === 0) return null;
  return (
    <>
      {offers.map((offer) => (
        <OfferCard
          key={String(offer.offerId)}
          authenticator={authenticator}
          client={client}
          inProject={inProject}
          offer={offer}
          profiles={resource.value?.imageProfiles}
          reload={resource.reload}
          stale={resource.error !== undefined}
        />
      ))}
    </>
  );
}

/**
 * Every waiting offer this build can show whole. The list carries only
 * envelopes, so each offer meets its kind's strict decode here, before anything
 * of it is shown: an unknown kind or payload field leaves that offer waiting.
 */
function shownOffers(
  listed: ReadonlyArray<ServiceOfferEnvelope>,
): ReadonlyArray<MobileServiceOffer> {
  const ready: MobileServiceOffer[] = [];
  for (const envelope of listed) {
    try {
      const offer = decodeServiceOffer(envelope);
      if (offer.kind !== "repo-lesson") ready.push(offer);
    } catch {
      continue;
    }
  }
  return ready;
}

function OfferCard(props: {
  readonly authenticator?: BiometricAuthenticator | undefined;
  readonly client: ServiceOfferClient;
  readonly inProject: boolean;
  readonly offer: MobileServiceOffer;
  readonly profiles: ServiceOfferEnvelopes["imageProfiles"];
  readonly reload: () => Promise<void>;
  readonly stale: boolean;
}) {
  const { offer } = props;
  const { colors } = useTheme();
  const deviceAuthenticator = useMemo(() => createExpoBiometricAuthenticator(), []);
  const [remember, setRemember] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [selecting, setSelecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [settled, setSettled] = useState(false);
  const [note, setNote] = useState<string>();
  const references = offer.kind === "generate" ? offer.references : undefined;
  const choices =
    offer.kind === "generate"
      ? imageOfferModelChoices(props.profiles ?? [], offer.suggested, references !== undefined)
      : [];
  const choice = choices.find((candidate) => candidate.id === selected) ?? choices[0];
  const [videoOptions, setVideoOptions] = useState<VideoClipOptions>();
  const [videoPicking, setVideoPicking] = useState<VideoOptionField>();
  const video =
    offer.kind === "video-generate"
      ? (() => {
          const options = videoOptions ?? offer.options;
          return {
            options,
            choices: videoOfferChoices(offer),
            described: describeVideoOffer(offer, options),
          };
        })()
      : undefined;
  const unavailable = props.stale || busy;

  async function decide(answer: ServiceOfferDecision) {
    if (inFlight.current || props.stale) return;
    inFlight.current = true;
    setBusy(true);
    setNote(undefined);
    try {
      const send = () => props.client.decide(answer);
      const result =
        answer.decision === "generate" ||
        answer.decision === "save" ||
        answer.decision === "transcribe" ||
        answer.decision === "narrate" ||
        answer.decision === "video-generate" ||
        answer.decision === "video-save"
          ? await decideWithConfirmation({
              authenticator: props.authenticator ?? deviceAuthenticator,
              reason: "approve",
              send,
            })
          : { status: "sent" as const, value: await send() };
      if (result.status === "blocked") setNote(result.message);
      else if (result.value.kind === "offer-refused") setNote(result.value.reason);
      else setSettled(true);
    } catch {
      setNote(MOBILE_COPY.approvalSendFailed);
    } finally {
      void props.reload();
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (settled) return null;
  const text = { ...mobileTypography.caption, color: colors.textSecondary };
  const cancel = () => void decide({ offerId: offer.offerId, decision: "cancel" });
  const canRemember =
    offer.kind === "video-generate"
      ? offer.canRemember
      : offer.kind !== "save" &&
        offer.kind !== "video-save" &&
        references === undefined &&
        (offer.kind !== "narrate" || offer.canRemember !== false);
  const approve = () => {
    if (offer.kind === "transcribe")
      void decide({ offerId: offer.offerId, decision: "transcribe", rememberForThread: remember });
    else if (offer.kind === "narrate")
      void decide({
        offerId: offer.offerId,
        decision: "narrate",
        rememberForThread: canRemember && remember,
      });
    else if (offer.kind === "save") void decide({ offerId: offer.offerId, decision: "save" });
    else if (offer.kind === "video-save")
      void decide({ offerId: offer.offerId, decision: "video-save" });
    else if (offer.kind === "video-generate" && video !== undefined)
      void decide({
        offerId: offer.offerId,
        decision: "video-generate",
        options: video.options,
        rememberForThread: canRemember && remember,
      });
    else if (choice !== undefined) {
      void decide({
        offerId: offer.offerId,
        decision: "generate",
        profileInstanceId: choice.profileInstanceId,
        modelId: choice.modelId,
        rememberForThread: references === undefined && remember,
        ...(references === undefined ? {} : { referenceImagesConfirmed: true }),
      });
    }
  };
  const rememberLabel =
    (offer.kind === "generate" || offer.kind === "video-generate") && props.inProject
      ? t("Don't ask again in this Project")
      : t("Don't ask again in this thread");
  const subject =
    offer.kind === "generate" || offer.kind === "video-generate"
      ? offer.prompt
      : offer.relativePath;
  const card = (
    <AskCard testID="mobile-service-offer">
      <AskCardHead kind="proposal" />
      <Text style={[mobileTypography.rowLabel, { color: colors.textStrong }]}>
        {offer.kind === "transcribe"
          ? t("Transcribe this recording?")
          : offer.kind === "narrate"
            ? t("Narrate this text to an audio file?")
            : offer.kind === "save"
              ? offer.fileCount === undefined
                ? t("Save this image as a new file?")
                : t`Save an icon set as ${String(offer.fileCount)} new files in this directory?`
              : offer.kind === "video-generate"
                ? t("Make this video clip?")
                : offer.kind === "video-save"
                  ? t("Save this video clip as a new file?")
                  : t("Generate this image?")}
      </Text>
      {subject.length > 0 ? <AskWell value={subject} /> : null}
      {offer.kind === "video-generate" ? (
        video === undefined ? null : (
          <>
            {offer.images.map((image, index) => (
              <Text key={index} style={text}>
                {image.signedIn === true
                  ? t`${VIDEO_IMAGE_ROLES[image.role]}: ${image.label} (signed-in page) · sent to ${offer.providerName}`
                  : t`${VIDEO_IMAGE_ROLES[image.role]}: ${image.label} · sent to ${offer.providerName}`}
              </Text>
            ))}
            <Text style={text}>
              {offer.profileName} · {offer.model.displayName}
            </Text>
            {VIDEO_OPTION_FIELDS.map((field) => (
              <Pressable
                key={field}
                accessibilityRole="button"
                disabled={unavailable || videoFieldChoices(video.choices, field).length < 2}
                onPress={() => setVideoPicking(field)}
                style={styles.choice}
              >
                <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>
                  {videoFieldLabel(field, video.options[field])}
                </Text>
              </Pressable>
            ))}
            <ModelPickerSheet
              visible={videoPicking !== undefined}
              onClose={() => setVideoPicking(undefined)}
              options={
                videoPicking === undefined
                  ? []
                  : videoFieldChoices(video.choices, videoPicking).map((value) => ({
                      id: String(value),
                      label: videoFieldLabel(videoPicking, value),
                    }))
              }
              selectedId={
                videoPicking === undefined ? undefined : String(video.options[videoPicking])
              }
              onSelect={(id) => {
                if (videoPicking !== undefined)
                  setVideoOptions({ ...video.options, ...videoFieldValue(videoPicking, id) });
                setVideoPicking(undefined);
              }}
            />
            <Text style={text}>{tShared(video.described.price)}</Text>
            {video.described.stop === undefined ? null : (
              <Text style={text}>{tShared(video.described.stop)}</Text>
            )}
            <Text style={text}>{tShared(video.described.retention)}</Text>
            {video.described.refusal === undefined ? null : (
              <Text style={text}>{tShared(video.described.refusal)}</Text>
            )}
          </>
        )
      ) : offer.kind === "video-save" ? (
        <Text style={text}>
          {t`${(offer.sizeBytes / 1_000_000).toFixed(1)} MB · The clip saves under the thread’s folder without replacing a file.`}
        </Text>
      ) : offer.kind === "transcribe" ? (
        <Text style={text}>
          {t`${tNumber(offer.sizeBytes)} bytes · Sent to ${offer.endpointName} (${offer.modelId}). Your provider may charge for transcription.`}
        </Text>
      ) : offer.kind === "narrate" ? (
        <>
          <Text style={text}>
            {offer.excerpt}
            {offer.characters > offer.excerpt.length ? "…" : ""}
          </Text>
          <Text style={text}>
            {offer.characters === 1
              ? t`${tNumber(offer.characters)} character · ${offer.format} · Voice ${offer.voice} on ${offer.endpointName} (${offer.modelId}). Saves on your computer without replacing a file. Your provider may charge for synthesis.`
              : t`${tNumber(offer.characters)} characters · ${offer.format} · Voice ${offer.voice} on ${offer.endpointName} (${offer.modelId}). Saves on your computer without replacing a file. Your provider may charge for synthesis.`}
          </Text>
        </>
      ) : offer.kind === "save" ? (
        <Text style={text}>
          {offer.fileCount === undefined
            ? t("The image saves under the thread’s folder without replacing a file.")
            : t(
                "The icons save under the thread’s folder; if any file already exists, nothing is written.",
              )}
        </Text>
      ) : (
        <>
          <Text style={text}>
            {offer.variantCount === 1
              ? t`${offer.variantCount} image · Uses the selected provider`
              : t`${offer.variantCount} images · Uses the selected provider`}
          </Text>
          {references === undefined ? null : (
            <>
              <Text style={text}>
                {t("These images will be sent to the selected image provider:")}
              </Text>
              {references.map((reference, index) => (
                <Text key={index} style={text}>
                  {reference.label}
                  {reference.signedIn === true ? t(" (signed-in page)") : ""}
                </Text>
              ))}
            </>
          )}
          <Pressable
            accessibilityRole="button"
            disabled={unavailable}
            onPress={() => setSelecting(true)}
            style={styles.choice}
          >
            <Text style={[mobileTypography.body, { color: colors.textPrimary }]}>
              {choice?.label ?? t("Choose an image model")}
            </Text>
          </Pressable>
          <ModelPickerSheet
            visible={selecting}
            onClose={() => setSelecting(false)}
            options={choices}
            selectedId={choice?.id}
            onSelect={(id) => {
              setSelected(id);
              setSelecting(false);
            }}
          />
        </>
      )}
      {canRemember ? (
        <View style={styles.remember}>
          <Text style={[text, styles.rememberLabel]}>{rememberLabel}</Text>
          <ThemeSwitch
            accessibilityLabel={rememberLabel}
            disabled={unavailable}
            onValueChange={setRemember}
            value={remember}
          />
        </View>
      ) : null}
      <ApprovalDecisionButtons
        allowDisabled={
          (offer.kind === "generate" && choice === undefined) ||
          (video !== undefined && !video.described.approvable)
        }
        allowLabel={
          offer.kind === "transcribe"
            ? t("Transcribe")
            : offer.kind === "narrate"
              ? t("Narrate")
              : offer.kind === "save" || offer.kind === "video-save"
                ? t("Save")
                : t("Generate")
        }
        busy={unavailable}
        denyLabel={
          offer.kind === "transcribe"
            ? t("Don't transcribe")
            : offer.kind === "narrate"
              ? t("Don't narrate")
              : offer.kind === "save" || offer.kind === "video-save"
                ? t("Don't save")
                : offer.kind === "video-generate"
                  ? t("Don't make it")
                  : t("Cancel")
        }
        onAllow={approve}
        onDeny={cancel}
        narrower={
          offer.kind !== "generate"
            ? undefined
            : {
                label: t("Let the agent draw it"),
                onPress: () => void decide({ offerId: offer.offerId, decision: "agent-draws" }),
              }
        }
      />
      {props.stale || note !== undefined ? (
        <Text accessibilityLiveRegion="polite" style={text}>
          {props.stale ? MOBILE_COPY.approvalReconnecting : tShared(note)}
        </Text>
      ) : null}
    </AskCard>
  );
  return <AskSlot requestId={String(offer.offerId)}>{card}</AskSlot>;
}

type VideoOptionField = keyof VideoClipOptions;
const VIDEO_OPTION_FIELDS: ReadonlyArray<VideoOptionField> = [
  "durationSeconds",
  "resolution",
  "aspectRatio",
  "audio",
];
const VIDEO_IMAGE_ROLES = {
  "first-frame": t("First frame"),
  "last-frame": t("Last frame"),
  reference: t("Reference"),
} as const;

function videoFieldChoices(
  choices: ReturnType<typeof videoOfferChoices>,
  field: VideoOptionField,
): ReadonlyArray<string | number | boolean> {
  switch (field) {
    case "durationSeconds":
      return choices.durations;
    case "resolution":
      return choices.resolutions;
    case "aspectRatio":
      return choices.aspectRatios;
    case "audio":
      return choices.audio;
  }
}

function videoFieldLabel(field: VideoOptionField, value: string | number | boolean): string {
  switch (field) {
    case "durationSeconds":
      return t`Length ${String(value)} s`;
    case "resolution":
      return t`Resolution ${String(value)}`;
    case "aspectRatio":
      return t`Aspect ratio ${String(value)}`;
    case "audio":
      return value === true ? t("With audio") : t("No audio");
  }
}

function videoFieldValue(field: VideoOptionField, id: string): Partial<VideoClipOptions> {
  switch (field) {
    case "durationSeconds":
      return { durationSeconds: Number(id) };
    case "resolution":
      return { resolution: id };
    case "aspectRatio":
      return { aspectRatio: id };
    case "audio":
      return { audio: id === "true" };
  }
}

const styles = StyleSheet.create({
  choice: { minHeight: 44, justifyContent: "center" },
  remember: { flexDirection: "row", alignItems: "center", gap: mobileSpacing.sm },
  rememberLabel: { flex: 1 },
});

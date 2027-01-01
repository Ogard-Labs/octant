import type { HiddenProviderModelRef } from "@octant/contracts";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EndpointModels, type EndpointModelsProps } from "./EndpointModels";
import type { ModelEndpointInstance } from "./endpointStatus";
import {
  GATEWAY,
  GATEWAY_SEEN,
  LOCAL,
  LOCAL_SEEN,
  model,
  modelOf,
  PLAN,
  seen,
} from "./harness.test-support";

function renderModels(
  input: {
    readonly endpoints?: EndpointModelsProps["endpoints"];
    readonly hiddenModels?: ReadonlyArray<HiddenProviderModelRef>;
    readonly withoutPrice?: true;
  } = {},
) {
  const onHiddenModelsChange = vi.fn<EndpointModelsProps["onHiddenModelsChange"]>(async () => true);
  const onModelContextWindowChange = vi.fn(async () => true);
  const onModelPriceChange = vi.fn(async () => true);
  const draw = (endpoints: EndpointModelsProps["endpoints"]) => (
    <EndpointModels
      endpoints={endpoints}
      folded
      hiddenModels={input.hiddenModels ?? []}
      onHiddenModelsChange={onHiddenModelsChange}
      onModelContextWindowChange={onModelContextWindowChange}
      onModelPriceChange={input.withoutPrice === true ? undefined : onModelPriceChange}
      onVerifyModelTools={vi.fn(async () => "supported" as const)}
    />
  );
  const view = render(draw(input.endpoints ?? both));
  return {
    onHiddenModelsChange,
    onModelContextWindowChange,
    onModelPriceChange,
    redraw: (endpoints: EndpointModelsProps["endpoints"]) => view.rerender(draw(endpoints)),
  };
}

const gateway = GATEWAY as ModelEndpointInstance;
const plan = PLAN as ModelEndpointInstance;
const local = LOCAL as ModelEndpointInstance;
const both = [
  { instance: gateway, observed: GATEWAY_SEEN, disabled: false },
  { instance: local, observed: LOCAL_SEEN, disabled: false },
];
const MANY = Array.from({ length: 13 }, (_, index) =>
  model(`catalog-${String(index + 1)}`, `Catalog ${String(index + 1)}`),
);
const withCatalog = [
  { instance: gateway, observed: seen(GATEWAY, MANY), disabled: false },
  { instance: local, observed: LOCAL_SEEN, disabled: false },
];
const list = (name: string) => screen.queryByRole("list", { name: `${name} models` });
/** The line an endpoint's models fold under, with how many there are. */
const fold = (name: string) =>
  screen.queryByText(name, { selector: "summary span" })?.closest("summary") ?? null;

/** Opens the fields under a model's name. */
const openModel = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(screen.getByRole("button", { name }));
  return screen.findByRole("group", { name: `Price for ${name}` });
};

describe("the models of every endpoint in one list", () => {
  it("puts each endpoint's models under its name, with what Octant knows about each", () => {
    renderModels();

    expect(within(list("Gateway")!).getAllByRole("listitem")).toHaveLength(2);
    const coder = within(list("Local models")!).getByRole("listitem");
    expect(coder).toHaveTextContent("32.8K context");
    expect(coder).toHaveTextContent("Reads images");
    expect(list("Gateway")).toHaveTextContent("$0.60 in, $2.50 out");
    expect(fold("Gateway")).toHaveTextContent("2 models");
  });

  it("starts a long catalog closed, opens it for a search, and closes it again after", async () => {
    const user = userEvent.setup();
    renderModels({ endpoints: withCatalog });
    expect(fold("Gateway")).toHaveTextContent("13 models");
    expect(list("Gateway")).toBeNull();
    expect(list("Local models")).toBeVisible();

    const search = screen.getByRole("searchbox", { name: "Search models" });
    await user.type(search, "catalog-7");
    expect(within(list("Gateway")!).getAllByRole("listitem")).toHaveLength(1);
    // An endpoint the search finds nothing at is left out.
    expect(fold("Local models")).toBeNull();

    await user.clear(search);
    expect(list("Gateway")).toBeNull();
    expect(list("Local models")).toBeVisible();
  });

  it("filters across the endpoints by what the model picker shows, and says when nothing is left", async () => {
    const user = userEvent.setup();
    renderModels({
      hiddenModels: [
        { providerInstanceId: GATEWAY.id, modelId: modelOf(GATEWAY_SEEN, "big-model").id },
      ],
    });
    const filter = screen.getByRole("group", { name: "Which models to list" });
    expect(within(filter).getByRole("button", { name: "Shown 2" })).toBeVisible();

    await user.click(within(filter).getByRole("button", { name: "Hidden 1" }));
    expect(within(list("Gateway")!).getAllByRole("listitem")).toHaveLength(1);
    expect(list("Local models")).toBeNull();

    await user.type(screen.getByRole("searchbox", { name: "Search models" }), "coder");
    expect(screen.getByRole("status")).toHaveTextContent("No models match.");
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(list("Gateway")).toBeVisible();
    expect(list("Local models")).toBeVisible();
  });

  it("keeps a search while the models are away, and says why each endpoint lists none", async () => {
    const user = userEvent.setup();
    const { redraw } = renderModels();
    const search = screen.getByRole("searchbox", { name: "Search models" });
    await user.type(search, "coder");
    redraw([{ instance: gateway, observed: seen(GATEWAY, []), disabled: true }]);
    expect(search).toBeVisible();
    expect(search).toHaveValue("coder");
    expect(screen.getByText(/It lists no models\./)).toBeVisible();
    expect(screen.queryByText("No models match.")).toBeNull();

    redraw(both);
    expect(list("Local models")).toBeVisible();
    expect(list("Gateway")).toBeNull();
  });

  it("hides one endpoint's model and keeps what is hidden at the others", async () => {
    const user = userEvent.setup();
    const coderHidden = {
      providerInstanceId: LOCAL.id,
      modelId: modelOf(LOCAL_SEEN, "coder").id,
    };
    const { onHiddenModelsChange } = renderModels({ hiddenModels: [coderHidden] });

    await user.click(screen.getByRole("switch", { name: "Show Big model in the model picker" }));
    expect(onHiddenModelsChange).toHaveBeenLastCalledWith([
      coderHidden,
      { providerInstanceId: GATEWAY.id, modelId: "big-model" },
    ]);
    await user.click(screen.getByRole("switch", { name: "Show Coder in the model picker" }));
    expect(onHiddenModelsChange).toHaveBeenLastCalledWith([]);
  });

  it("builds on a switch whose change is still on its way, so neither undoes the other", async () => {
    const user = userEvent.setup();
    const { onHiddenModelsChange } = renderModels();
    const first = Promise.withResolvers<boolean>();
    onHiddenModelsChange.mockReturnValueOnce(first.promise);
    const big = screen.getByRole("switch", { name: "Show Big model in the model picker" });

    await user.click(big);
    expect(big).not.toBeChecked();
    await user.click(screen.getByRole("switch", { name: "Show Coder in the model picker" }));
    expect(onHiddenModelsChange).toHaveBeenLastCalledWith([
      { providerInstanceId: GATEWAY.id, modelId: "big-model" },
      { providerInstanceId: LOCAL.id, modelId: "coder" },
    ]);
    // The later change carries the first one, so the first one's refusal says nothing.
    await act(async () => first.resolve(false));
    expect(screen.queryByText("Couldn't save what the model picker shows.")).toBeNull();
  });

  it("says a switch the computer did not take, and shows what it holds", async () => {
    const user = userEvent.setup();
    const { onHiddenModelsChange } = renderModels();
    onHiddenModelsChange.mockResolvedValueOnce(false);
    const big = screen.getByRole("switch", { name: "Show Big model in the model picker" });

    await user.click(big);
    expect(await screen.findByText("Couldn't save what the model picker shows.")).toBeVisible();
    expect(big).toBeChecked();
    await user.click(big);
    expect(screen.queryByText("Couldn't save what the model picker shows.")).toBeNull();
  });
});

describe("a model's price", () => {
  it("is saved once, when the person leaves its three boxes", async () => {
    const user = userEvent.setup();
    const { onModelPriceChange } = renderModels();
    await openModel(user, "Big model");

    await user.type(screen.getByRole("textbox", { name: "Input price for Big model" }), "3");
    await user.tab();
    await user.tab();
    await user.type(screen.getByRole("textbox", { name: "Output price for Big model" }), "15");
    // Between the boxes nothing is sent, and nothing is asked for either.
    expect(onModelPriceChange).not.toHaveBeenCalled();
    expect(screen.queryByText("Enter both the input and the output price.")).toBeNull();

    await user.click(screen.getByRole("searchbox", { name: "Search models" }));
    expect(onModelPriceChange).toHaveBeenCalledExactlyOnceWith(GATEWAY.id, "big-model", {
      input: 3,
      output: 15,
    });
  });

  it("is saved by Enter, and not again by leaving the box after it", async () => {
    const user = userEvent.setup();
    const { onModelPriceChange } = renderModels();
    await openModel(user, "Small model");

    const input = screen.getByRole("textbox", { name: "Input price for Small model" });
    expect(input).toHaveValue("0.6");
    await user.clear(input);
    await user.type(input, "0,7{Enter}");
    await user.click(screen.getByRole("searchbox", { name: "Search models" }));
    expect(onModelPriceChange).toHaveBeenCalledExactlyOnceWith(GATEWAY.id, "small-model", {
      input: 0.7,
      output: 2.5,
    });
  });

  it("goes back to Octant's own list when the boxes are emptied", async () => {
    const user = userEvent.setup();
    const { onModelPriceChange } = renderModels();
    await openModel(user, "Small model");

    await user.clear(screen.getByRole("textbox", { name: "Input price for Small model" }));
    await user.clear(screen.getByRole("textbox", { name: "Output price for Small model" }));
    await user.click(screen.getByRole("searchbox", { name: "Search models" }));
    expect(onModelPriceChange).toHaveBeenCalledExactlyOnceWith(
      GATEWAY.id,
      "small-model",
      undefined,
    );
  });

  it("asks for the missing half, and names a price it cannot read, without sending either", async () => {
    const user = userEvent.setup();
    const { onModelPriceChange } = renderModels();
    await openModel(user, "Big model");
    const input = screen.getByRole("textbox", { name: "Input price for Big model" });
    const output = screen.getByRole("textbox", { name: "Output price for Big model" });

    await user.type(input, "3{Enter}");
    expect(screen.getByText("Enter both the input and the output price.")).toBeVisible();
    expect(output).toBeInvalid();
    expect(input).not.toBeInvalid();

    await user.type(output, "cheap{Enter}");
    expect(screen.getByText("Write a price as a number up to 10000, such as 0.25.")).toBeVisible();
    expect(output).toBeInvalid();
    expect(output).toHaveAccessibleDescription(/Write a price as a number/);
    expect(onModelPriceChange).not.toHaveBeenCalled();
  });

  it("keeps a price the computer refused, says so, and sends it again when asked", async () => {
    const user = userEvent.setup();
    const { onModelPriceChange } = renderModels();
    onModelPriceChange.mockResolvedValue(false);
    const boxes = await openModel(user, "Small model");

    const output = screen.getByRole("textbox", { name: "Output price for Small model" });
    await user.clear(output);
    await user.type(output, "9{Enter}");
    expect(await within(boxes).findByRole("alert")).toHaveTextContent("Couldn't save this price.");
    expect(output).toHaveValue("9");
    expect(output).toHaveAccessibleDescription(/Couldn't save this price\./);
    expect(onModelPriceChange).toHaveBeenCalledTimes(1);

    // The reason goes as it is sent again, so the focus moves to the boxes it is about.
    onModelPriceChange.mockResolvedValue(true);
    await user.click(within(boxes).getByRole("button", { name: "Retry" }));
    expect(onModelPriceChange).toHaveBeenCalledTimes(2);
    expect(onModelPriceChange).toHaveBeenLastCalledWith(GATEWAY.id, "small-model", {
      input: 0.6,
      output: 9,
    });
    expect(within(boxes).queryByRole("alert")).toBeNull();
    expect(boxes).toContainElement(document.activeElement as HTMLElement);
    expect(output).toHaveValue("9");
  });

  it("sends a refused price again when the person leaves the boxes", async () => {
    const user = userEvent.setup();
    const { onModelPriceChange } = renderModels();
    onModelPriceChange.mockResolvedValueOnce(false);
    const boxes = await openModel(user, "Small model");
    const output = screen.getByRole("textbox", { name: "Output price for Small model" });
    await user.clear(output);
    await user.type(output, "9{Enter}");
    await within(boxes).findByRole("alert");

    await user.click(screen.getByRole("searchbox", { name: "Search models" }));
    expect(onModelPriceChange).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(within(boxes).queryByRole("alert")).toBeNull());
  });

  it("takes what is typed in the next box while the context window is being saved", async () => {
    const user = userEvent.setup();
    const { onModelContextWindowChange, redraw } = renderModels();
    const saving = Promise.withResolvers<boolean>();
    onModelContextWindowChange.mockReturnValueOnce(saving.promise);
    await openModel(user, "Big model");

    await user.type(screen.getByRole("textbox", { name: "Context window for Big model" }), "64000");
    await user.tab();
    expect(onModelContextWindowChange).toHaveBeenCalledOnce();
    // The endpoint counts as busy meanwhile, as while it is checked.
    redraw([{ instance: gateway, observed: GATEWAY_SEEN, disabled: true }]);
    const input = screen.getByRole("textbox", { name: "Input price for Big model" });
    expect(input).toHaveFocus();
    await user.keyboard("3");
    await act(async () => saving.resolve(true));
    expect(input).toHaveFocus();
    expect(input).toHaveValue("3");
  });

  it("keeps what is being typed while the computer reports the same model again", async () => {
    const user = userEvent.setup();
    const { redraw } = renderModels();
    await openModel(user, "Big model");
    const input = screen.getByRole("textbox", { name: "Input price for Big model" });
    await user.type(input, "3");

    const again = seen(GATEWAY, [
      model("big-model", "Big model", { contextLimit: 200_000 }),
      model("small-model", "Small model"),
    ]);
    redraw([{ instance: gateway, observed: again, disabled: false }]);
    expect(input).toHaveValue("3");
  });

  it("shows what Octant's list says in the empty boxes, and `Not set` where it says nothing", async () => {
    const user = userEvent.setup();
    renderModels({
      endpoints: [
        {
          instance: gateway,
          observed: seen(GATEWAY, [
            model("gpt-5.6-luna", "GPT-5.6 Luna"),
            model("mystery", "Mystery"),
          ]),
          disabled: false,
        },
      ],
    });
    await openModel(user, "GPT-5.6 Luna");
    const listed = screen.getByRole("textbox", { name: "Input price for GPT-5.6 Luna" });
    expect(listed).toHaveAttribute("placeholder", "$0.20");
    const cached = screen.getByRole("textbox", { name: "Cached input price for GPT-5.6 Luna" });
    expect(cached).toHaveAttribute("placeholder", "$0.02");
    // A price of one's own replaces the list whole.
    await user.type(listed, "1");
    expect(cached).toHaveAttribute("placeholder", "Same as input");

    await openModel(user, "Mystery");
    expect(screen.getByRole("textbox", { name: "Input price for Mystery" })).toHaveAttribute(
      "placeholder",
      "Not set",
    );
  });

  it("says no price of Octant's list on a plan, which bills none of it by the token", async () => {
    const user = userEvent.setup();
    const models = [
      model("gpt-5.6-luna", "GPT-5.6 Luna", { contextLimit: 272_000 }),
      model("gpt-5-pro", "GPT-5 Pro", { priceOverride: { input: 1, output: 2 } }),
    ];
    renderModels({
      endpoints: [{ instance: plan, observed: seen(PLAN, models), disabled: false }],
    });
    const rows = within(list("ChatGPT plan")!).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("272K context");
    expect(rows[0]).not.toHaveTextContent("$");
    // One the person entered is theirs to see, and prices Octant's estimates.
    expect(rows[1]).toHaveTextContent("$1 in, $2 out");

    const boxes = await openModel(user, "GPT-5.6 Luna");
    expect(boxes).toHaveTextContent("Your plan isn't billed by the token.");
    expect(boxes).not.toHaveTextContent("The service bills its own price.");
  });

  it("is not offered where the computer keeps none, and the context window still is", async () => {
    const user = userEvent.setup();
    renderModels({ withoutPrice: true });
    await user.click(screen.getByRole("button", { name: "Big model" }));
    expect(
      await screen.findByRole("textbox", { name: "Context window for Big model" }),
    ).toBeVisible();
    expect(screen.queryByRole("group", { name: "Price for Big model" })).toBeNull();
  });
});

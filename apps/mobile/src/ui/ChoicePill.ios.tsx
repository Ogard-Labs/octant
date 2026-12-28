import {
  Button,
  Host,
  HStack,
  Image,
  Menu,
  Section,
  Spacer,
  Text,
  Toggle,
} from "@expo/ui/swift-ui";
import {
  accessibilityIdentifier,
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  contentShape,
  fixedSize,
  frame,
  padding,
  shapes,
  font,
  foregroundStyle,
  lineLimit,
  underline,
} from "@expo/ui/swift-ui/modifiers";
import { isLiquidGlassAvailable } from "expo-glass-effect";
import { useTheme } from "../../design-system";
import type { ChoicePillProps } from "./ChoicePill";
import { choiceMenuLabel, choicePillLabels } from "./choicePillLabels";
import { FILTER_WORD } from "./filterLine";
import { systemSymbol } from "./symbols";
import { MIN_TAP_TARGET } from "./touchTarget";

/** The system's own pull-down button, with its choice checked in the menu. */
export function ChoicePill<Id extends string>(props: ChoicePillProps<Id>) {
  const { colors, scheme, surfaceStyle } = useTheme();
  const glass = surfaceStyle !== "flat" && isLiquidGlassAvailable();
  const { label, spoken } = choicePillLabels(props);
  const on = props.neutral !== undefined && props.selected !== props.neutral;
  const look = props.look ?? "pill";
  const setting = look === "setting";
  const { action } = props;
  const symbol = action === undefined ? undefined : systemSymbol(action.icon);
  const ink = on ? colors.accent : colors.textSecondary;
  return (
    <Host
      colorScheme={scheme}
      ignoreSafeArea="all"
      matchContents={setting ? { vertical: true } : true}
    >
      <Menu
        label={
          <HStack
            spacing={5}
            modifiers={
              setting
                ? [
                    padding({ horizontal: 10, vertical: 5 }),
                    frame({ minHeight: MIN_TAP_TARGET }),
                    contentShape(shapes.rectangle()),
                  ]
                : look === "pill"
                  ? []
                  : [
                      frame({ minHeight: look === "filter" ? FILTER_WORD.height : MIN_TAP_TARGET }),
                      contentShape(shapes.rectangle()),
                    ]
            }
          >
            {setting ? (
              <Text
                modifiers={[
                  font({ textStyle: "subheadline" }),
                  foregroundStyle(colors.textPrimary),
                  fixedSize({ horizontal: false, vertical: true }),
                ]}
              >
                {props.title}
              </Text>
            ) : null}
            {setting ? <Spacer minLength={0} /> : null}
            <Text
              modifiers={[
                look === "title"
                  ? font({ textStyle: "title2", weight: "semibold" })
                  : font({ textStyle: "subheadline", weight: "medium" }),
                foregroundStyle(look === "title" ? colors.textPrimary : ink),
                setting ? fixedSize({ horizontal: false, vertical: true }) : lineLimit(1),
                ...(look === "title" ? [underline({ isActive: true, pattern: "solid" })] : []),
              ]}
            >
              {label}
            </Text>
            <Image color={ink} size={10} systemName="chevron.down" />
          </HStack>
        }
        modifiers={[
          ...(look === "pill"
            ? [buttonStyle(glass ? "glass" : "bordered"), buttonBorderShape("capsule")]
            : [buttonStyle("plain")]),
          accessibilityLabel(spoken),
          accessibilityIdentifier(props.testID),
        ]}
      >
        <Section title={props.title}>
          {props.options.map((option) => (
            <Toggle
              isOn={option.id === props.selected}
              key={option.id}
              label={choiceMenuLabel(option)}
              onIsOnChange={() => props.onSelect(option.id)}
            />
          ))}
        </Section>
        {action === undefined ? null : (
          <Section>
            <Button
              label={action.label}
              onPress={action.onPress}
              {...(symbol === undefined ? {} : { systemImage: symbol })}
            />
          </Section>
        )}
      </Menu>
    </Host>
  );
}

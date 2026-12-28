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
import { FILTER_WORD } from "./filterLine";
import { systemSymbol } from "./symbols";

/** The system's own pull-down button, with its choice checked in the menu. */
export function ChoicePill<Id extends string>(props: ChoicePillProps<Id>) {
  const { colors, scheme, surfaceStyle } = useTheme();
  const glass = surfaceStyle !== "flat" && isLiquidGlassAvailable();
  const chosen = props.options.find((option) => option.id === props.selected);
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
                    frame({ minHeight: 44 }),
                    contentShape(shapes.rectangle()),
                  ]
                : look === "filter"
                  ? [frame({ minHeight: FILTER_WORD.height }), contentShape(shapes.rectangle())]
                  : []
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
              {chosen?.label ?? props.title}
            </Text>
            <Image color={ink} size={10} systemName="chevron.down" />
          </HStack>
        }
        modifiers={[
          ...(look === "pill"
            ? [buttonStyle(glass ? "glass" : "bordered"), buttonBorderShape("capsule")]
            : [buttonStyle("plain")]),
          accessibilityLabel(
            chosen === undefined ? props.title : `${props.title}, ${chosen.label}`,
          ),
          accessibilityIdentifier(props.testID),
        ]}
      >
        <Section title={props.title}>
          {props.options.map((option) => (
            <Toggle
              isOn={option.id === props.selected}
              key={option.id}
              label={option.label}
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

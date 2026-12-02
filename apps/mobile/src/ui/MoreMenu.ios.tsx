import { Button, Host, Menu, RNHostView, Section, Toggle } from "@expo/ui/swift-ui";
import { accessibilityIdentifier, accessibilityLabel, disabled } from "@expo/ui/swift-ui/modifiers";
import { useTheme } from "../../design-system";
import type { MoreMenuItem, MoreMenuProps } from "./MoreMenu";
import { systemSymbol } from "./symbols";

function menuItem(item: MoreMenuItem) {
  const symbol = item.icon === undefined ? undefined : systemSymbol(item.icon);
  const modifiers = item.disabled === true ? [disabled(true)] : undefined;
  if (item.checked !== undefined) {
    return (
      <Toggle
        isOn={item.checked}
        key={item.id}
        label={item.label}
        onIsOnChange={() => item.onPress()}
        {...(symbol === undefined ? {} : { systemImage: symbol })}
        {...(modifiers === undefined ? {} : { modifiers })}
      />
    );
  }
  return (
    <Button
      key={item.id}
      label={item.label}
      onPress={item.onPress}
      {...(symbol === undefined ? {} : { systemImage: symbol })}
      {...(modifiers === undefined ? {} : { modifiers })}
    />
  );
}

/** More as the system's pull-down menu: one tap opens it from the trigger. */
export function MoreMenu(props: MoreMenuProps) {
  const { scheme } = useTheme();
  const sections = props.sections.filter((section) => section.items.length > 0);
  return (
    <Host colorScheme={scheme} ignoreSafeArea="all" matchContents testID={props.testID}>
      <Menu
        label={
          <RNHostView boundedByHost matchContents>
            <>{props.children}</>
          </RNHostView>
        }
        modifiers={[accessibilityLabel(props.label), accessibilityIdentifier(props.testID)]}
      >
        {sections.map((section) => {
          const symbol = section.icon === undefined ? undefined : systemSymbol(section.icon);
          return section.folded === true ? (
            <Menu
              key={section.id}
              label={section.title ?? ""}
              {...(symbol === undefined ? {} : { systemImage: symbol })}
            >
              {section.items.map(menuItem)}
            </Menu>
          ) : (
            <Section
              key={section.id}
              {...(section.title === undefined ? {} : { title: section.title })}
            >
              {section.items.map(menuItem)}
            </Section>
          );
        })}
      </Menu>
    </Host>
  );
}

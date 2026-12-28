import { Image, StyleSheet } from "react-native";
export interface DrawingProps {
  readonly uri: string;
  readonly onError: () => void;
  readonly decorative?: boolean;
}
export function CanvasDrawingImage({ uri, onError }: DrawingProps) {
  return (
    <Image
      accessible={false}
      source={{ uri }}
      onError={onError}
      resizeMode="contain"
      style={StyleSheet.absoluteFill}
    />
  );
}

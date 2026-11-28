// Window glass: puts the system's public NSGlassEffectView (macOS 26 and
// later) behind an Electron window's web contents, takes it away again, and
// says whether this system has it. Nothing here reaches a private AppKit or
// CoreAnimation API.
//
// The app's floor is macOS 14, so the class is weak-linked through
// @available: on an older system the module still loads and answers
// "unavailable", and the host keeps Electron's sidebar vibrancy.
#import <AppKit/AppKit.h>
#include <node_api.h>
#include <cstdint>
#include <cstring>

namespace {
NSString *const glassIdentifier = @"octant-window-glass";

napi_value status(napi_env env, const char *value) {
  napi_value object, item;
  napi_create_object(env, &object);
  napi_create_string_utf8(env, value, NAPI_AUTO_LENGTH, &item);
  napi_set_named_property(env, object, "status", item);
  return object;
}

bool glassAvailable() {
  if (@available(macOS 26.0, *)) return [NSGlassEffectView class] != nil;
  return false;
}

// AppKit is only safe on the main thread, and only the Electron main process
// owns a BrowserWindow, so the module refuses anywhere else.
bool browserMain(napi_env env) {
  if (![NSThread isMainThread]) return false;
  napi_value global, process, type;
  char name[24] = {};
  size_t length = 0;
  return napi_get_global(env, &global) == napi_ok &&
         napi_get_named_property(env, global, "process", &process) == napi_ok &&
         napi_get_named_property(env, process, "type", &type) == napi_ok &&
         napi_get_value_string_utf8(env, type, name, sizeof(name), &length) == napi_ok &&
         length == 7 && std::strcmp(name, "browser") == 0;
}

// The one argument is BrowserWindow.getNativeWindowHandle(): a Buffer holding
// the window's NSView pointer. Glass goes into that window's content view.
NSView *contentView(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 1)
    return nil;
  bool buffer = false;
  void *bytes = nullptr;
  size_t size = 0;
  uintptr_t pointer = 0;
  if (napi_is_buffer(env, args[0], &buffer) != napi_ok || !buffer ||
      napi_get_buffer_info(env, args[0], &bytes, &size) != napi_ok || size != sizeof(pointer))
    return nil;
  std::memcpy(&pointer, bytes, size);
  if (pointer == 0) return nil;
  NSView *view = (__bridge NSView *)(reinterpret_cast<void *>(pointer));
  if (![view isKindOfClass:[NSView class]] || view.window == nil) return nil;
  return view.window.contentView;
}

NSView *existingGlass(NSView *content) {
  for (NSView *subview in content.subviews)
    if ([subview.identifier isEqualToString:glassIdentifier]) return subview;
  return nil;
}

napi_value available(napi_env env, napi_callback_info) {
  napi_value value;
  napi_get_boolean(env, glassAvailable(), &value);
  return value;
}

napi_value attach(napi_env env, napi_callback_info info) {
  if (!browserMain(env) || !glassAvailable()) return status(env, "unavailable");
  @autoreleasepool {
    @try {
      NSView *content = contentView(env, info);
      if (content == nil) return status(env, "unavailable");
      if (existingGlass(content) != nil) return status(env, "attached");
      if (@available(macOS 26.0, *)) {
        NSGlassEffectView *glass = [[NSGlassEffectView alloc] initWithFrame:content.bounds];
        glass.identifier = glassIdentifier;
        glass.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        glass.style = NSGlassEffectViewStyleRegular;
        // Below every sibling, as Electron places its own vibrancy view, so the
        // web contents and everything they draw stay on top of the glass.
        [content addSubview:glass positioned:NSWindowBelow relativeTo:nil];
        return status(env, "attached");
      }
      return status(env, "unavailable");
    } @catch (NSException *exception) {
      (void)exception;
      return status(env, "unavailable");
    }
  }
}

napi_value detach(napi_env env, napi_callback_info info) {
  if (!browserMain(env)) return status(env, "unavailable");
  @autoreleasepool {
    @try {
      NSView *content = contentView(env, info);
      if (content == nil) return status(env, "unavailable");
      [existingGlass(content) removeFromSuperview];
      return status(env, "detached");
    } @catch (NSException *exception) {
      (void)exception;
      return status(env, "unavailable");
    }
  }
}

napi_value initialize(napi_env env, napi_value exports) {
  napi_property_descriptor methods[] = {
      {"available", nullptr, available, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"attach", nullptr, attach, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"detach", nullptr, detach, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, 3, methods);
  return exports;
}
}  // namespace
NAPI_MODULE(window_glass, initialize)

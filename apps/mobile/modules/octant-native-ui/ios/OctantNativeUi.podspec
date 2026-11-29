Pod::Spec.new do |s|
  s.name           = 'OctantNativeUi'
  s.version        = '0.1.0'
  s.summary        = 'Octant native file previews and hardware keyboard shortcuts'
  s.description    = 'Presents Quick Look previews for cached thread files and exposes hardware keyboard shortcuts in the iOS shortcut overlay.'
  s.license        = 'UNLICENSED'
  s.author         = 'Octant'
  s.homepage       = 'https://octant.sh'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.frameworks     = 'QuickLook', 'UIKit'

  s.dependency 'ExpoModulesCore'

  s.source_files = '*.swift'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end

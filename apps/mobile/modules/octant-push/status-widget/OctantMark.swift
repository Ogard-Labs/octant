import SwiftUI

/// The Octant mark, drawn from the same blade as the app's own mark (the
/// `aperture` symbol in `apps/web/public/icons.svg`): one rounded blade
/// turned eight times in a 100-unit box, under the mark's own slant.
struct OctantMark: Shape {
  /// The blade's three edges, in the order the mark's path draws them.
  static let edges: [(CGPoint, CGPoint)] = [
    (CGPoint(x: -2.272, y: -20.936), CGPoint(x: 37.062, y: -21.118)),
    (CGPoint(x: 37.697, y: -22.831), CGPoint(x: 15.328, y: -42.222)),
    (CGPoint(x: 13.952, y: -42.123), CGPoint(x: -3.014, y: -22.551)),
  ]
  static let cornerRadius: CGFloat = 0.975
  static let slant = CGAffineTransform(
    a: 1.0461, b: -0.0134, c: -0.1278, d: 1.0067, tx: 50, ty: 50)

  func path(in rect: CGRect) -> Path {
    let edges = Self.edges
    // Each corner is where two edges would meet; the arc between them is
    // the rounding the mark's path spells out.
    let corners = (0..<3).map { Self.crossing(edges[$0], edges[($0 + 1) % 3]) }
    var blade = Path()
    blade.move(to: edges[0].0)
    for index in 0..<3 {
      blade.addArc(
        tangent1End: corners[index], tangent2End: corners[(index + 1) % 3],
        radius: Self.cornerRadius)
    }
    blade.closeSubpath()

    let scale = min(rect.width, rect.height) / 100
    let fit = CGAffineTransform(
      a: scale, b: 0, c: 0, d: scale,
      tx: rect.midX - 50 * scale, ty: rect.midY - 50 * scale)
    var mark = Path()
    for turn in 0..<8 {
      let placed = CGAffineTransform(rotationAngle: CGFloat(turn) * .pi / 4)
        .concatenating(Self.slant)
        .concatenating(fit)
      mark.addPath(blade, transform: placed)
    }
    return mark
  }

  private static func crossing(
    _ first: (CGPoint, CGPoint), _ second: (CGPoint, CGPoint)
  ) -> CGPoint {
    let (a, b) = first
    let (c, d) = second
    let denominator = (a.x - b.x) * (c.y - d.y) - (a.y - b.y) * (c.x - d.x)
    let left = a.x * b.y - a.y * b.x
    let right = c.x * d.y - c.y * d.x
    return CGPoint(
      x: (left * (c.x - d.x) - (a.x - b.x) * right) / denominator,
      y: (left * (c.y - d.y) - (a.y - b.y) * right) / denominator)
  }
}

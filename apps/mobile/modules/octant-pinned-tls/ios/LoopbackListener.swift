// A port open on this phone's own 127.0.0.1 while one page of a paired
// computer is shown in the app's web view. It passes bytes and parses none:
// who may be answered, and what is sent on, is the client runtime's to decide.
//
// It listens on the loopback address alone, on a port the system picks, so
// nothing off the device reaches it. Other apps on the device can, so what it
// holds is bounded here too: a set number of connections, and one read each,
// taken only when the runtime asks for it.
// This file imports nothing from Expo so it can be built and run on a Mac.

import Foundation
import Network

public final class LoopbackListener {
  /// Connections held at once; one more is dropped unread.
  public static let maxConnections = 40
  /// Connections still sending their last bytes; past this the oldest is dropped.
  public static let maxEnding = 16
  /// How long a connection that was ended has to take what is left.
  public static let endingTime: TimeInterval = 5
  /// The most one read hands back.
  public static let maxReadBytes = 64 * 1024

  private let queue = DispatchQueue(label: "sh.octant.loopback")
  private var listener: NWListener?
  private var opened: ((UInt16?) -> Void)?
  private var connections: [Int: NWConnection] = [:]
  private var ending: [(id: Int, connection: NWConnection)] = []
  private var arrived: [Int] = []
  private var accepting: [(Int?) -> Void] = []
  private var nextId = 0
  private var stopped = false

  public init() {}

  /// Opens the port and says which one it got; nil when the system gave none.
  public func open(completion: @escaping (UInt16?) -> Void) {
    queue.async { [self] in
      guard listener == nil, !stopped else { return completion(nil) }
      let parameters = NWParameters.tcp
      parameters.requiredInterfaceType = .loopback
      parameters.requiredLocalEndpoint = NWEndpoint.hostPort(host: "127.0.0.1", port: .any)
      guard let listener = try? NWListener(using: parameters) else {
        stopped = true
        return completion(nil)
      }
      self.listener = listener
      opened = completion
      listener.newConnectionHandler = { [weak self] candidate in
        guard let self else { return LoopbackListener.refuse(candidate) }
        self.take(candidate)
      }
      listener.stateUpdateHandler = { [weak self] state in
        guard let self else { return }
        switch state {
        case .ready:
          let answer = self.opened
          self.opened = nil
          answer?(self.listener?.port?.rawValue)
        case .failed, .cancelled:
          // The system closes a port the app no longer runs behind.
          self.finish()
        default:
          break
        }
      }
      listener.start(queue: queue)
    }
  }

  /// The next connection, waiting for one; nil once the port is closed.
  public func accept(completion: @escaping (Int?) -> Void) {
    queue.async { [self] in
      if !arrived.isEmpty { return completion(arrived.removeFirst()) }
      if stopped { return completion(nil) }
      accepting.append(completion)
    }
  }

  /// The next bytes, waiting for at least one; nil once the other end finished or is gone.
  public func read(_ id: Int, completion: @escaping (Data?) -> Void) {
    queue.async { [self] in
      guard let connection = connections[id] else { return completion(nil) }
      connection.receive(minimumIncompleteLength: 1, maximumLength: LoopbackListener.maxReadBytes) {
        data, _, _, _ in
        completion(data.flatMap { $0.isEmpty ? nil : $0 })
      }
    }
  }

  /// Answers once the system took the bytes, and false when the connection is gone.
  public func write(_ id: Int, _ bytes: Data, completion: @escaping (Bool) -> Void) {
    queue.async { [self] in
      guard let connection = connections[id] else { return completion(false) }
      connection.send(content: bytes, completion: .contentProcessed { completion($0 == nil) })
    }
  }

  /// Closes a connection once what was written has left.
  public func end(_ id: Int) {
    queue.async { [self] in
      guard let connection = connections.removeValue(forKey: id) else { return }
      ending.append((id, connection))
      if ending.count > LoopbackListener.maxEnding { ending.removeFirst().connection.forceCancel() }
      connection.send(
        content: nil, contentContext: .finalMessage, isComplete: true,
        completion: .contentProcessed { _ in })
      drain(connection, id: id)
      queue.asyncAfter(deadline: .now() + LoopbackListener.endingTime) { [weak self] in
        self?.ended(id)
      }
    }
  }

  /// Drops a connection at once, whatever is still unsent.
  public func close(_ id: Int) {
    queue.async { [self] in connections.removeValue(forKey: id)?.forceCancel() }
  }

  /// Closes the port and every connection it took.
  public func stop() {
    queue.async { [self] in finish() }
  }

  private func take(_ candidate: NWConnection) {
    guard !stopped, connections.count < LoopbackListener.maxConnections else {
      return LoopbackListener.refuse(candidate, on: queue)
    }
    nextId += 1
    connections[nextId] = candidate
    candidate.start(queue: queue)
    if accepting.isEmpty { arrived.append(nextId) } else { accepting.removeFirst()(nextId) }
  }

  /// Drops a connection that was never taken. One that was not started keeps its
  /// socket open however it is cancelled, so it is started first.
  private static func refuse(_ candidate: NWConnection, on queue: DispatchQueue = .global()) {
    candidate.start(queue: queue)
    candidate.forceCancel()
  }

  /// Reads away what the other end still sends. Closing with bytes unread
  /// would reset the connection and could cost it the end of its answer.
  private func drain(_ connection: NWConnection, id: Int) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: LoopbackListener.maxReadBytes) {
      [weak self] _, _, isComplete, error in
      guard let self, self.ending.contains(where: { $0.id == id }) else { return }
      if isComplete || error != nil { return self.ended(id) }
      self.drain(connection, id: id)
    }
  }

  private func ended(_ id: Int) {
    guard let at = ending.firstIndex(where: { $0.id == id }) else { return }
    ending.remove(at: at).connection.cancel()
  }

  private func finish() {
    guard !stopped else { return }
    stopped = true
    listener?.stateUpdateHandler = nil
    // Still handed what arrived before the port closed, which it then drops.
    listener?.cancel()
    listener = nil
    for connection in connections.values { connection.forceCancel() }
    for held in ending { held.connection.forceCancel() }
    connections = [:]
    ending = []
    arrived = []
    opened?(nil)
    opened = nil
    for waiting in accepting { waiting(nil) }
    accepting = []
  }
}

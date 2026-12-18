import type { Workspace } from './model';

/**
 * A small two-step projectile simulation demonstrating vector formulas and connected values.
 * Coordinates use an upward-positive y axis; gravity accelerates downward.
 */
export function createDemoWorkspace(): Workspace {
  return {
    nodes: [
      {
        id: 'initial-state',
        title: 'Initial state',
        position: { x: 0, y: 0 },
        size: { width: 440, height: 192 },
        inputs: [],
        outputs: [
          { id: 'position', name: 'position', formula: '[0, 0]' },
          { id: 'velocity', name: 'velocity', formula: '[4, 8]' },
        ],
      },
      {
        id: 'environment',
        title: 'Environment',
        position: { x: 0, y: 280 },
        size: { width: 440, height: 192 },
        inputs: [],
        outputs: [
          { id: 'gravity', name: 'gravity', formula: '[0, -9.81]' },
          { id: 'dt', name: 'dt', formula: '0.5' },
        ],
      },
      {
        id: 'step-1',
        title: 'Physics step 1',
        position: { x: 600, y: 0 },
        size: { width: 440, height: 292 },
        inputs: [
          { id: 'position-in', name: 'position' },
          { id: 'velocity-in', name: 'velocity' },
          { id: 'gravity-in', name: 'gravity' },
          { id: 'dt-in', name: 'dt' },
        ],
        outputs: [
          { id: 'position-out', name: 'positionNext', formula: 'position + velocity * dt + gravity * dt^2 / 2' },
          { id: 'velocity-out', name: 'velocityNext', formula: 'velocity + gravity * dt' },
        ],
      },
      {
        id: 'step-2',
        title: 'Physics step 2',
        position: { x: 1200, y: 0 },
        size: { width: 440, height: 292 },
        inputs: [
          { id: 'position-in', name: 'position' },
          { id: 'velocity-in', name: 'velocity' },
          { id: 'gravity-in', name: 'gravity' },
          { id: 'dt-in', name: 'dt' },
        ],
        outputs: [
          { id: 'position-out', name: 'positionNext', formula: 'position + velocity * dt + gravity * dt^2 / 2' },
          { id: 'velocity-out', name: 'velocityNext', formula: 'velocity + gravity * dt' },
        ],
      },
    ],
    wires: [
      { id: 'wire-initial-position', from: { nodeId: 'initial-state', cellId: 'position' }, to: { nodeId: 'step-1', cellId: 'position-in' } },
      { id: 'wire-initial-velocity', from: { nodeId: 'initial-state', cellId: 'velocity' }, to: { nodeId: 'step-1', cellId: 'velocity-in' } },
      { id: 'wire-gravity-step-1', from: { nodeId: 'environment', cellId: 'gravity' }, to: { nodeId: 'step-1', cellId: 'gravity-in' } },
      { id: 'wire-dt-step-1', from: { nodeId: 'environment', cellId: 'dt' }, to: { nodeId: 'step-1', cellId: 'dt-in' } },
      { id: 'wire-position-step-2', from: { nodeId: 'step-1', cellId: 'position-out' }, to: { nodeId: 'step-2', cellId: 'position-in' } },
      { id: 'wire-velocity-step-2', from: { nodeId: 'step-1', cellId: 'velocity-out' }, to: { nodeId: 'step-2', cellId: 'velocity-in' } },
      { id: 'wire-gravity-step-2', from: { nodeId: 'environment', cellId: 'gravity' }, to: { nodeId: 'step-2', cellId: 'gravity-in' } },
      { id: 'wire-dt-step-2', from: { nodeId: 'environment', cellId: 'dt' }, to: { nodeId: 'step-2', cellId: 'dt-in' } },
    ],
    groups: [],
  };
}

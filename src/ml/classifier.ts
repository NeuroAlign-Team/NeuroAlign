import modelJson from './model.json';
import type { RepEvent } from '../types';

const EXPECTED_CLASSES = ['clean', 'lean', 'shrug', 'combined'] as const;
const EXPECTED_FEATURES = [
  'peakLean', 'peakShrug', 'minTorso', 'peakArm', 'durationMs', 'riseSpeed',
] as const;

type DecisionTree = {
  childrenLeft: number[];
  childrenRight: number[];
  feature: number[];
  threshold: number[];
  values: number[][];
};

type ClassifierModel = {
  algorithm: string;
  classes: string[];
  features: string[];
  mean: number[];
  std: number[];
  trees: DecisionTree[];
};

type Prediction = { label: string; probs: Record<string, number> };

const MODEL = modelJson as ClassifierModel;

function modelIsReady(model: ClassifierModel): boolean {
  const featureCount = EXPECTED_FEATURES.length;
  if (model.algorithm !== 'random_forest'
    || model.classes.length !== EXPECTED_CLASSES.length
    || !EXPECTED_CLASSES.every((name, index) => model.classes[index] === name)
    || model.features.length !== featureCount
    || !EXPECTED_FEATURES.every((name, index) => model.features[index] === name)
    || model.mean.length !== featureCount
    || model.std.length !== featureCount
    || ![...model.mean, ...model.std].every(Number.isFinite)
    || !model.std.every((value) => value > 0)
    || model.trees.length === 0) return false;

  return model.trees.every((tree) => {
    const nodeCount = tree.childrenLeft.length;
    return nodeCount > 0
      && tree.childrenRight.length === nodeCount
      && tree.feature.length === nodeCount
      && tree.threshold.length === nodeCount
      && tree.values.length === nodeCount
      && tree.childrenLeft.every((child) => child === -1 || (child >= 0 && child < nodeCount))
      && tree.childrenRight.every((child) => child === -1 || (child >= 0 && child < nodeCount))
      && tree.feature.every((feature) => feature === -2 || (feature >= 0 && feature < featureCount))
      && tree.threshold.every(Number.isFinite)
      && tree.values.every((row) => row.length === model.classes.length && row.every(Number.isFinite));
  });
}

/** Predict a rep from the exported participant-trained Random Forest. */
export function predictRep(rep: RepEvent): Prediction {
  if (!modelIsReady(MODEL)) return { label: 'unknown', probs: {} };

  const values = [
    rep.peakLean,
    rep.peakShrug,
    rep.minTorso,
    rep.peakArm,
    rep.durationMs,
    rep.riseSpeed,
  ];
  if (!values.every(Number.isFinite)) return { label: 'unknown', probs: {} };
  const standardized = values.map((value, index) => (value - MODEL.mean[index]) / MODEL.std[index]);
  const probabilities = Array(MODEL.classes.length).fill(0) as number[];

  for (const tree of MODEL.trees) {
    let node = 0;
    let steps = 0;
    while (tree.childrenLeft[node] !== -1) {
      if (steps++ >= tree.childrenLeft.length) return { label: 'unknown', probs: {} };
      const feature = tree.feature[node];
      node = standardized[feature] <= tree.threshold[node]
        ? tree.childrenLeft[node]
        : tree.childrenRight[node];
      if (node < 0 || node >= tree.childrenLeft.length) return { label: 'unknown', probs: {} };
    }
    for (let classIndex = 0; classIndex < probabilities.length; classIndex++) {
      probabilities[classIndex] += tree.values[node][classIndex] / MODEL.trees.length;
    }
  }

  const probs = Object.fromEntries(MODEL.classes.map((name, index) => [name, probabilities[index]]));
  const bestIndex = probabilities.indexOf(Math.max(...probabilities));
  return { label: MODEL.classes[bestIndex], probs };
}

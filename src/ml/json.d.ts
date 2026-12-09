declare module '*.json' {
  const value: {
    algorithm: string;
    classes: string[];
    features: string[];
    mean: number[];
    std: number[];
    trees: {
      childrenLeft: number[];
      childrenRight: number[];
      feature: number[];
      threshold: number[];
      values: number[][];
    }[];
  };
  export default value;
}

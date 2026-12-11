// Observed behaviour that is recorded but not judged, and checks a run could not exercise (with the reason). Neither prints PASS.
export const observations = [];
export const notCovered = [];

export const observe = (what, detail) => {
  observations.push({ what, detail });
  console.log(`OBSERVED: ${what} ${JSON.stringify(detail)}`);
};

export const skipCheck = (what, reason) => {
  notCovered.push({ what, reason });
  console.log(`NOT COVERED: ${what}: ${reason}`);
};

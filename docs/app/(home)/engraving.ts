// Both the loading SVG and the processor texture use this 512-unit drawing.
export const markPath = "M147 302V116L256 225L365 116V236";
export const bonds = Array.from({ length: 7 }, (_, i) => {
  const y = 98 + i * 38;
  const x = 104 - (i % 3) * 10;
  return { path: `M-144 ${y}H${36 + i * 3}l20 20H${x}`, x, y: y + 20 };
});

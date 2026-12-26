fn monochromeColor(normal: vec3f, timeSeconds: f32) -> vec3f {
  let unitNormal = normalize(normal);
  let lightDirection = normalize(vec3f(0.45, 0.7, 1.0));
  let diffuse = max(dot(unitNormal, lightDirection), 0.0);
  let rim = pow(1.0 - abs(unitNormal.z), 2.0);
  let breathing = 0.5 + 0.5 * sin(timeSeconds * 0.16);
  let shade = clamp(0.17 + diffuse * 0.52 + rim * 0.20 + breathing * 0.025, 0.0, 1.0);
  return vec3f(shade);
}

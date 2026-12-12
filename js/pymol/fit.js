// Least-squares superposition (Kabsch, via the quaternion method of Horn) for align and super.
// kabsch(mobile, target) returns { ttt, rms }: ttt moves mobile points onto target.

export function kabsch(P, Q) {
  const n = P.length;
  const cp = [0, 0, 0], cq = [0, 0, 0];
  for (let k = 0; k < n; k++) for (let d = 0; d < 3; d++) { cp[d] += P[k][d] / n; cq[d] += Q[k][d] / n; }
  let Sxx = 0, Sxy = 0, Sxz = 0, Syx = 0, Syy = 0, Syz = 0, Szx = 0, Szy = 0, Szz = 0;
  for (let k = 0; k < n; k++) {
    const x = P[k][0] - cp[0], y = P[k][1] - cp[1], z = P[k][2] - cp[2];
    const X = Q[k][0] - cq[0], Y = Q[k][1] - cq[1], Z = Q[k][2] - cq[2];
    Sxx += x * X; Sxy += x * Y; Sxz += x * Z; Syx += y * X; Syy += y * Y; Syz += y * Z; Szx += z * X; Szy += z * Y; Szz += z * Z;
  }
  const N = [
    [Sxx + Syy + Szz, Syz - Szy, Szx - Sxz, Sxy - Syx],
    [Syz - Szy, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz],
    [Szx - Sxz, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy],
    [Sxy - Syx, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz]
  ];
  const q = topEigenvector(N);
  const [w, x, y, z] = q;
  const R = [
    [w * w + x * x - y * y - z * z, 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), w * w - x * x + y * y - z * z, 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), w * w - x * x - y * y + z * z]
  ];
  const t = [0, 1, 2].map(r => cq[r] - (R[r][0] * cp[0] + R[r][1] * cp[1] + R[r][2] * cp[2]));
  const ttt = { R, t };
  let s = 0;
  for (let k = 0; k < n; k++) { const v = applyTTT(ttt, P[k]); s += (v[0] - Q[k][0]) ** 2 + (v[1] - Q[k][1]) ** 2 + (v[2] - Q[k][2]) ** 2; }
  return { ttt, rms: Math.sqrt(s / Math.max(1, n)) };
}

export function applyTTT({ R, t }, v) {
  return [0, 1, 2].map(r => R[r][0] * v[0] + R[r][1] * v[1] + R[r][2] * v[2] + t[r]);
}

export function rmsd(P, Q) {
  let s = 0;
  for (let k = 0; k < P.length; k++) s += (P[k][0] - Q[k][0]) ** 2 + (P[k][1] - Q[k][1]) ** 2 + (P[k][2] - Q[k][2]) ** 2;
  return Math.sqrt(s / Math.max(1, P.length));
}

// largest eigenvector of a symmetric 4x4 matrix (Jacobi rotations)
function topEigenvector(M) {
  const a = M.map(r => r.slice());
  const v = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off += a[p][q] ** 2;
    if (off < 1e-22) break;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) {
      if (Math.abs(a[p][q]) < 1e-30) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 4; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
      for (let k = 0; k < 4; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < 4; k++) { const vkp = v[k][p], vkq = v[k][q]; v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq; }
    }
  }
  let best = 0;
  for (let k = 1; k < 4; k++) if (a[k][k] > a[best][best]) best = k;
  const q = [v[0][best], v[1][best], v[2][best], v[3][best]];
  const n = Math.hypot(...q);
  return q.map(x => x / n);
}

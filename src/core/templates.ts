export interface Template {
  id: string;
  title: string;
  description: string;
  category: string;
  /** Script text of the new, unsaved workspace. */
  text: string;
  accent: 'energy' | 'motion' | 'finance' | 'circle';
}

export const TEMPLATES: Template[] = [
  {
    id: 'kinetic-energy',
    title: 'Kinetic Energy',
    category: 'Physics & Engineering',
    description: 'KE = ½mv² wired to Trials, Velocity and Mass, with a chart of energy against speed.',
    accent: 'energy',
    text: `Trials = [1, 2, 3, 4, 5]
v = [10, 20, 30, 40, 50]
v.Unit = "m/s"
m = 3
m.Unit = "kg"
m.Column = 1
m.Row = 8
KE = 0.5 * m * v.^2
KE.Unit = "J"
KE.NumberFormat = "number"
KE.Decimals = 2
KE.AlignDecimal = true
G = Graph(KE, x=v)
Format("A1:C1", FontWeight="bold")
`,
  },
  {
    id: 'projectile-motion',
    title: 'Projectile motion',
    category: 'Physics & Engineering',
    description: 'Launch speed and angle in degrees, a time series and the flight path.',
    accent: 'motion',
    text: `AngleMode("degrees")
v0 = 20
v0.Unit = "m/s"
angle = 45
g = 9.81
t = [0, 0.5, 1, 1.5, 2, 2.5, 3]
x = v0*cos(angle)*t
y = v0*sin(angle)*t - 0.5*g*t.^2
G = Graph(y, x=x)
`,
  },
  {
    id: 'compound-interest',
    title: 'Compound interest',
    category: 'Finance',
    description: 'A balance growing year by year, shown as currency-style numbers.',
    accent: 'finance',
    text: `principal = 1000
rate = 0.05
rate.NumberFormat = "percent"
years = [0, 1, 2, 3, 4, 5]
balance = principal*(1 + rate).^years
balance.NumberFormat = "number"
balance.Decimals = 2
balance.FontWeight = "bold"
G = Graph(balance, x=years)
`,
  },
  {
    id: 'unit-circle',
    title: 'Unit circle',
    category: 'Mathematics',
    description: 'Cosine and sine of angles, and a check that r = 1.',
    accent: 'circle',
    text: `a = [0, 0.5, 1, 1.5, 2, 2.5, 3]*pi/2
c = cos(a)
s = sin(a)
r(u, v) = sqrt(u.^2 + v.^2)
check = r(c, s)
`,
  },
];

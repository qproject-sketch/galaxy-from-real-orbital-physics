# Galaxy from Real Orbital Physics

An interactive 3D WebGL astrophysical simulation and explorer of a barred spiral galaxy containing **320,000 stars** governed by real gravitational potentials, differential rotation, and explorable Keplerian planetary systems.

## Purpose

Most web galaxy visualisations spin stars as a rigid body or follow simple hand-tuned paths. The purpose of this app is to make **real galactic orbital mechanics** intuitive, visual, and interactive directly in the browser:

- **Demonstrate why spiral galaxies behave the way they do** — including flat galactic rotation curves (~220 km/s) produced by a dark-matter halo, differential rotation across galactic radii, epicyclic and vertical oscillations, and two-arm logarithmic spiral density waves.
- **Bridge galactic and planetary scales** — letting you pan across a 100,000+ light-year galaxy and fly straight down into **40 notable star systems** with orbiting Keplerian planets, or inspect the central **supermassive black hole** (Sagittarius A\* analogue).
- **Serve as a real-time, zero-backend educational sandbox** — built with custom GPU shaders in Three.js so anyone can inspect stars, toggle visual layers, and scrub through millions of years (`Myr`) of orbital evolution smoothly on the web.

## Physics & Features

- **4-Component Gravitational Potential** (`src/physics/galacticPotential.ts`):
  - **Central Supermassive Black Hole**: Softened Keplerian point mass ($4.3 \times 10^6\,M_\odot$).
  - **Galactic Bulge**: Hernquist density profile.
  - **Stellar Disc**: Miyamoto-Nagai axisymmetric disc potential.
  - **Dark-Matter Halo**: Navarro–Frenk–White (NFW) profile calibrated for a realistic flat Milky Way rotation curve.
- **320,000 GPU-Driven Stars & Galactic Structure**: Stars distributed across the galactic core, central bar, logarithmic spiral arms, thin disc, and outer halo, coloured by OBAFGKM spectral class, accompanied by dust lanes and H II emission nebulae.
- **Interactive Exploration**:
  - Search and fly to **40 notable planetary systems** or **Sagittarius A\***.
  - Hover and click to inspect star, orbit, black hole, and planet telemetry.
  - Adjust simulation speed from `0` to `100 Myr/s` (`Space` to pause/resume, `Esc` to close the inspector).
  - Toggle **Dust**, **Nebulae**, **Orbit lines**, **Labels**, and **Bloom**, or replay the cinematic intro flight.

## Tech Stack

- **React 19** + **TypeScript**
- **Three.js** with custom GLSL vertex/fragment shaders
- **Tailwind CSS v4**
- **Vite**

## Run Locally

**Prerequisites:** Node.js 22+

1. Install dependencies:
   ```bash
   npm install
   ```
2. Start the development server:
   ```bash
   npm run dev
   ```
3. Build and preview the production bundle:
   ```bash
   npm run build
   npm run preview
   ```

## Host on GitHub Pages

This project includes a GitHub Actions workflow (`.github/workflows/deploy.yml`) that automatically builds and deploys the app to GitHub Pages whenever you push to the `main` branch.

1. Initialize Git and push this repository to GitHub:
   ```bash
   git init -b main
   git add .
   git commit -m "Initial commit"
   git remote add origin https://github.com/<your-username>/<your-repo-name>.git
   git push -u origin main
   ```
2. In your GitHub repository, open **Settings → Pages**.
3. Under **Build and deployment → Source**, select **GitHub Actions**.
4. The workflow will run automatically (or you can trigger it manually from the **Actions** tab) and publish your site to `https://<your-username>.github.io/<your-repo-name>/`.

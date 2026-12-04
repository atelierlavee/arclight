// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { ChevronLeft, Clock } from "lucide-react";

type Recipe = { name: string; minutes: number; serves: number; colour: string; ingredients: string[]; steps: string[] };

const RECIPES: Recipe[] = [
  {
    name: "Dal tadka",
    minutes: 40,
    serves: 4,
    colour: "#f59e0b",
    ingredients: ["1 cup toor dal", "1 onion, chopped", "2 tomatoes, chopped", "1 tsp cumin seeds", "2 cloves garlic", "½ tsp turmeric", "Ghee, salt, coriander"],
    steps: [
      "Rinse the dal and pressure-cook with turmeric and 3 cups of water for 3 whistles.",
      "Fry onion in ghee until golden, add garlic and tomatoes, cook until soft.",
      "Stir in the dal, season, simmer 5 minutes.",
      "Temper cumin in hot ghee and pour over. Finish with coriander.",
    ],
  },
  {
    name: "Lemon garlic pasta",
    minutes: 20,
    serves: 2,
    colour: "#facc15",
    ingredients: ["200 g spaghetti", "3 cloves garlic", "1 lemon", "Olive oil", "Parmesan", "Chilli flakes", "Parsley"],
    steps: [
      "Cook the pasta in well-salted water; keep a cup of the water.",
      "Warm sliced garlic and chilli in olive oil without browning.",
      "Toss in the pasta, lemon zest and juice, a splash of pasta water.",
      "Finish with parmesan and parsley.",
    ],
  },
  {
    name: "Overnight oats",
    minutes: 5,
    serves: 1,
    colour: "#a3e635",
    ingredients: ["½ cup rolled oats", "½ cup milk", "2 tbsp yoghurt", "1 tsp honey", "Berries"],
    steps: ["Stir everything but the berries together in a jar.", "Leave in the fridge overnight.", "Top with berries in the morning."],
  },
  {
    name: "Vegetable fried rice",
    minutes: 25,
    serves: 3,
    colour: "#fb923c",
    ingredients: ["3 cups cooked rice, cold", "2 eggs", "1 cup mixed vegetables", "2 spring onions", "Soy sauce", "Sesame oil"],
    steps: [
      "Scramble the eggs in a hot wok and set aside.",
      "Stir-fry the vegetables for 2–3 minutes.",
      "Add the rice, break it up, and fry until it starts to crisp.",
      "Season with soy and sesame oil; fold in egg and spring onions.",
    ],
  },
];

export function RecipesCover() {
  const [open, setOpen] = useState<Recipe | null>(null);
  if (open) {
    return (
      <article className="mx-auto w-full max-w-2xl flex-1 bg-white p-5 md:p-8">
        <button type="button" onClick={() => setOpen(null)} className="mb-4 flex items-center gap-1 text-sm text-orange-600">
          <ChevronLeft className="size-4" /> All recipes
        </button>
        <h1 className="text-3xl font-bold">{open.name}</h1>
        <p className="mt-1 flex items-center gap-1.5 text-sm text-zinc-500">
          <Clock className="size-4" /> {open.minutes} min · serves {open.serves}
        </p>
        <h2 className="mt-6 font-semibold">Ingredients</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[15px]">
          {open.ingredients.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <h2 className="mt-6 font-semibold">Method</h2>
        <ol className="mt-2 list-decimal space-y-2 pl-5 text-[15px] leading-relaxed">
          {open.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </article>
    );
  }
  return (
    <div className="flex-1 p-4 md:p-6">
      <h1 className="mb-4 text-xl font-semibold">Saved recipes</h1>
      <div className="grid gap-3 sm:grid-cols-2">
        {RECIPES.map((recipe) => (
          <button
            key={recipe.name}
            type="button"
            onClick={() => setOpen(recipe)}
            className="flex items-center gap-4 rounded-xl bg-white p-3 text-left shadow-sm ring-1 ring-zinc-200 hover:ring-orange-300"
          >
            <span className="size-16 shrink-0 rounded-lg" style={{ background: `radial-gradient(circle at 40% 40%, #fff7 0 20%, ${recipe.colour})` }} />
            <span>
              <span className="block font-semibold">{recipe.name}</span>
              <span className="text-sm text-zinc-500">
                {recipe.minutes} min · serves {recipe.serves}
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

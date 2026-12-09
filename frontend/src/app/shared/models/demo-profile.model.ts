export interface DemoPlanning {
  active: boolean;
  from: string | null;
  to: string | null;
  days: number;
}

export interface DemoProfile {
  id: string;
  name: string;
  householdName: string | null;
  householdSize: number;
  role: string | null;
  cookingLevel: string;
  modules: string[];
  planning: DemoPlanning;
  goals: string[];
  allergies: string[];
  likes: string[];
  dislikes: string[];
  notes: string;
}

export interface DemoProfile {
  id: string;
  name: string;
  householdName: string | null;
  householdSize: number;
  role: string | null;
  cookingLevel: string;
  modules: string[];
  goals: string[];
  allergies: string[];
  likes: string[];
  dislikes: string[];
  notes: string;
}

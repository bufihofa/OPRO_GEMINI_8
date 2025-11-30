import type { QuestionAnswer } from "../utils/tsvReader";

export async function generatePrompts(
    metaPrompt: string, 
    k: number,
    temperature: number,
    model: string
): Promise<string[]> {
    // fetch API from localhost:3000/api/generate

    const response = await fetch('http://localhost:3000/api/generate', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            metaPrompt,
            k,
            temperature,
            model
        })
    });

    if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
    }

    const data = await response.json();
    return data.prompts; // Assuming the response contains an array of prompts in 'prompts' key

}

export async function scorePrompt(
    prompt: string,
    questions: QuestionAnswer[],
    temperature: number,
    model: string
): Promise<number> {
    const response = await fetch('http://localhost:3000/api/score', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            prompt,
            questions,
            temperature,
            model
        })
    });
    if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
    }
    const data = await response.json();
    return data.accuracy; 
}

/**
 * Generate prompts using dual meta-prompt strategy
 * @param metaPrompt1 - General exploration meta-prompt
 * @param metaPrompt2 - Top-focused exploitation meta-prompt
 * @param k - Number of prompts to generate from each meta-prompt
 * @param temperature - Temperature for generation
 * @param model - Model name to use
 * @returns Array of generated prompts (2k total)
 */
export async function generatePromptsDual(
    metaPrompt1: string,
    metaPrompt2: string,
    k: number,
    temperature: number,
    model: string
): Promise<string[]> {
    const response = await fetch('http://localhost:3000/api/generate-dual', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            metaPrompt1,
            metaPrompt2,
            k,
            temperature,
            model
        })
    });

    if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
    }

    const data = await response.json();
    console.log(`Generated ${data.phase1Count} exploration + ${data.phase2Count} exploitation prompts`);
    return data.prompts;
}
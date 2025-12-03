export interface QuestionAnswer {
  question: string;
  goldAnswer: string;
}

/**
 * Đọc file TSV và parse dữ liệu
 * @param filePath - Đường dẫn đến file TSV
 * @returns Promise chứa mảng các object {question, goldAnswer}
 */
// export async function readTSVFile(filePath: string): Promise<QuestionAnswer[]> {
//   try {
//     // Fetch file từ đường dẫn
//     const response = await fetch(filePath);
    
//     if (!response.ok) {
//       throw new Error(`Failed to fetch file: ${response.statusText}`);
//     }
    
//     // Đọc nội dung file
//     const text = await response.text();
    
//     // Split theo dòng
//     const lines = text.split('\n').filter(line => line.trim() !== '');
    
//     // Parse mỗi dòng
//     const results: QuestionAnswer[] = lines.map((line, index) => {
//       try {
//         // Split theo tab character
//         const columns = line.split('\t');
        
//         if (columns.length < 2) {
//           console.warn(`Line ${index + 1} doesn't have enough columns`);
//           return null;
//         }
        
//         // Column 0: question
//         // Column 1: goldAnswer
//         const question = columns[0].trim();
//         const goldAnswer = Number(columns[1].trim());
        
//         return {
//           question,
//           goldAnswer,
//         };
//       } catch (error) {
//         console.error(`Error parsing line ${index + 1}:`, error);
//         return null;
//       }
//     }).filter((item): item is QuestionAnswer => item !== null);
    
//     return results;
//   } catch (error) {
//     console.error('Error reading TSV file:', error);
//     throw error;
//   }
// }

// Đọc dữ liệu AquA từ file json
// {"question": "Two friends plan to walk along a 43-km trail, starting at opposite ends of the trail at the same time. If Friend P's rate is 15% faster than Friend Q's, how many kilometers will Friend P have walked when they pass each other?", "options": ["A)21", "B)21.5", "C)22", "D)22.5", "E)23"], "rationale": "If Q complete x kilometers, then P completes 1.15x kilometers.\nx + 1.15x = 43\n2.15x=43\nx = 43/2.15 = 20\nThen P will have have walked 1.15*20=23 km.\nThe answer is E.", "correct": "E"}
// {"question": "In the coordinate plane, points (x, 1) and (5, y) are on line k. If line k passes through the origin and has slope 1/5, then what are the values of x and y respectively?", "options": ["A)4 and 1", "B)1 and 5", "C)5 and 1", "D)3 and 5", "E)5 and 3"], "rationale": "Line k passes through the origin and has slope 1/5 means that its equation is y=1/5*x.\nThus: (x, 1)=(5, 1) and (5, y) = (5,1) -->x=5 and y=1\nAnswer: C", "correct": "C"}
// {"question": "For all numbers p and q, the operation @ is defined by p@q = p^2 - pq. If xy \u2260 0, then which of the following can be equal to zero?\nI. x@y\nII. (xy)@y\nIII. x@(x + y)", "options": ["A)II", "B)I and II", "C)I and III", "D)II and III", "E)All of the above"], "rationale": "p@q = p^2 - pq=p(p-q).... so p@q will be zero if p=q or p=0.. but a cannot be equal to 0.. as per Q, x and y can take any int value except 0...\nnow lets look at the choices..\nwhen x=y, it will be 0... so ok...\nwhen we put xy=y, it is possible when x=1 and y any integer... so ok again\nwhen we put x=x+y.... only possibility when y=0 and it is given x and y cannot be 0....so not possible\nonly l and ll possible ans B....", "correct": "B"}

export async function readTSVFile(filePath: string): Promise<QuestionAnswer[]> {
  try {
    // Fetch file từ đường dẫn
    const response = await fetch(filePath);
    if (!response.ok) {
      throw new Error(`Failed to fetch file: ${response.statusText}`);
    }
    // Đọc nội dung file
    const text = await response.text();
    console.log("File content loaded ", text);
    // Split theo dòng
    const lines = text.split('\n').filter(line => line.trim() !== '');
    // Parse mỗi dòng
    const results: QuestionAnswer[] = lines.map((line, index) => {
      try {
        // Parse as JSON
        const obj = JSON.parse(line);
        // question = obj.question + "\nOptions: " + obj.options.join(" ");
        const question = obj.question.trim() + "\nOptions: " + obj.options.join(" ").trim();
        console.log("Parsed question:", question);
        const goldAnswer = obj.correct.trim();
        return { 
          question,
          goldAnswer,
        };
      } catch (error) {
        console.error(`Error parsing line ${index + 1}:`, error);
        return null;
      }
    }).filter((item): item is QuestionAnswer => item !== null);
    
    return results;
  } catch (error) {
    console.error('Error reading TSV file:', error);
    throw error;
  }
}
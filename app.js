const express = require('express');
const { OpenAI } = require('openai');
require('dotenv').config();

const multer = require("multer");
const cors = require("cors");
const path = require("path");
const fs = require("fs");

const { PDFParse } = require('pdf-parse');
const Tesseract = require("tesseract.js");

const app = express();
const PORT = process.env.PORT || 3050;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static files
app.use(express.static(path.join(__dirname, 'public')));


// Create uploads folder if it doesn't exist
const uploadDir = "./uploads";
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir);
}

// Configure multer
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        const uniqueName = Date.now() + "-" + file.originalname;
        cb(null, uniqueName);
    },
});

const upload = multer({ storage });

// Routes
app.get('/', (req, res) => {
    res.send('Hello, World! 🌎 <br> <a href="/chat">Go to Chat</a> ');
});

// Upload endpoint
app.post("/upload", upload.single("file"), (req, res) => {
    res.json({
        message: "File uploaded successfully",
        file: req.file,
    });
});

// Start server
app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});

const client = new OpenAI(
    { apiKey: process.env.OPENAI_API_KEY }
);


async function extractText(filePath) {
    const data = fs.readFileSync(filePath);
    console.log(`Extracting text from ${filePath}... (File size: ${(data.length / 1024).toFixed(2)} KB)`);

    if (filePath.endsWith(".pdf")) {
        const uint8Array = new Uint8Array(data);

        const pdf = await new PDFParse(uint8Array);
        content = await pdf.getText();
        console.log(`Extracted ${content.length} characters from PDF.`, content);
        return content.text;
    }

    return data.toString(); // txt, etc.
}

async function extractTextFromImage(filePath) {
    const { data: { text } } = await Tesseract.recognize(filePath, "eng");
    return text;
}

function chunkText(text, chunkSize = 500, overlap = 100) {
    const chunks = [];
    for (let i = 0; i < text.length; i += chunkSize - overlap) {
        chunks.push(text.slice(i, i + chunkSize));
    }
    return chunks;
}

async function embedChunks(chunks) {
    const embeddings = [];

    for (const chunk of chunks) {
        const res = await client.embeddings.create({
            model: "text-embedding-3-small",
            input: chunk,
        });

        embeddings.push({
            text: chunk,
            embedding: res.data[0].embedding,
        });
    }

    return embeddings;
}

//in-memory vector store (look into remote persistent storage)
let vectorStore = [];

function cosineSimilarity(a, b) {
    const dot = a.reduce((sum, val, i) => sum + val * b[i], 0);
    const magA = Math.sqrt(a.reduce((sum, val) => sum + val * val, 0));
    const magB = Math.sqrt(b.reduce((sum, val) => sum + val * val, 0));
    return dot / (magA * magB);
}

async function retrieveRelevant(query, vectorStore) {
    const queryEmbedding = await client.embeddings.create({
        model: "text-embedding-3-small",
        input: query,
    });

    const qVec = queryEmbedding.data[0].embedding;

    const scored = vectorStore.map(item => ({
        text: item.text,
        score: cosineSimilarity(qVec, item.embedding),
    }));

    return scored
        .sort((a, b) => b.score - a.score)
        .slice(0, 3) // top 3 chunks
        .map(x => x.text);
}


const GenerationPresets = {
    STRICT: {
        temperature: 0,
        top_p: 0.8,
        frequency_penalty: 0,
        presence_penalty: 0,
        description: "Maximum determinism (code, math, validation)"
    },

    PRECISE: {
        temperature: 0.2,
        top_p: 0.9,
        frequency_penalty: 0,
        presence_penalty: 0,
        description: "Factual, low hallucination (Q&A, docs)"
    },

    BALANCED: {
        temperature: 0.7,
        top_p: 1,
        frequency_penalty: 0.2,
        presence_penalty: 0.1,
        description: "General purpose (chat, explanations)"
    },

    PROFESSIONAL: {
        temperature: 0.5,
        top_p: 1,
        frequency_penalty: 0.3,
        presence_penalty: 0,
        description: "Emails, business writing"
    },

    CASUAL: {
        temperature: 0.7,
        top_p: 0.95,
        frequency_penalty: 0.2,
        presence_penalty: 0.3,
        description: "Friendly, human-like tone"
    },

    CREATIVE: {
        temperature: 0.9,
        top_p: 0.9,
        frequency_penalty: 0.3,
        presence_penalty: 0.6,
        description: "Stories, expressive writing"
    },

    BRAINSTORM: {
        temperature: 1.0,
        top_p: 0.95,
        frequency_penalty: 0.2,
        presence_penalty: 0.8,
        description: "Idea generation, divergent thinking"
    },

    CHAOTIC: {
        temperature: 2.0,
        top_p: 1.0,
        frequency_penalty: 2.0,
        presence_penalty: 2.0,
        description: "Max creativity, unpredictable"
    }
};

let conversationHistory = [];

app.get('/chat', (req, res) => {
    res.send(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>AI Chatbot</title>
            <meta charset="UTF-8" />
            <script src="https://cdn.jsdelivr.net/npm/marked/marked.min.js"></script>
            <script src="https://cdn.jsdelivr.net/npm/dompurify/dist/purify.min.js"></script>
            <style>
                body {
                    font-family: Arial;
                    text-align: center;
                    padding: 50px;
                }

                #drop-zone {
                    border: 2px dashed #aaa;
                    border-radius: 10px;
                    padding: 40px;
                    cursor: pointer;
                    transition: 0.3s;
                }

                #drop-zone.dragover {
                    background-color: #f0f8ff;
                    border-color: #333;
                }
                #response {
                    text-align: left;
                }   
            </style>            
        </head>
        <body>
            <h1>Chat with AI</h1>
            <div id="drop-zone">
                Drop file here or click to upload
            </div>

            <input type="file" id="fileInput" hidden />
            <div id="fileList">
                No files uploaded yet.
            </div>
            <form id="chatForm">
                <p>
                <textarea id="message" name="message" rows="4" cols="50" placeholder="Type your message..." required></textarea>
                </p>
                <select id="style" name="style">
                    ${Object.entries(GenerationPresets).map(([key, preset]) => `<option value="${key}">${key} - ${preset.description}</option>`).join('')}
                </select>
                <button type="submit" name="action" value="continue">Continue Chat</button>
                <button type="submit" name="action" value="new">Start New Chat</button>
            </form>
            <pre><div id="response"></div></pre>
            <script>
                files = [];
                document.getElementById('chatForm').addEventListener('submit', async function(e) {
                    e.preventDefault();
                    const message = document.getElementById('message').value;
                    const style = document.getElementById('style').value;
                    const action = e.submitter?.value;   // "send" or "save"
                    const actionName = e.submitter?.name; // "action"
                    const resDiv = document.getElementById('response');
                    const fileInput = document.getElementById('fileInput');

                    resDiv.textContent = 'Thinking...';
                    try {
                        const response = await fetch('/api/chat', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ message, style, [actionName]: action, files})
                        });


                        const reader = response.body.getReader();
                        const decoder = new TextDecoder();

                        let buffer = "";
                        let firstChunk = true;
                        let reply = "";

                        while (true) {
                            const { value, done } = await reader.read();

                            if (done) break;
                            if (firstChunk) {
                                resDiv.textContent = '';
                                firstChunk = false;
                            }

                            buffer += decoder.decode(value, { stream: true });

                            // Split on newline (NDJSON format)
                            const parts = buffer.split("\\n");
                            buffer = parts.pop(); // keep incomplete chunk

                            for (const part of parts) {
                                if (!part.trim()) continue;

                                const json = JSON.parse(part);
                                console.log("Chunk:", json);
                                if (json.chunk && json.chunk.reply) {
                                    reply += json.chunk.reply;
                                    resDiv.innerHTML = renderMarkdown(reply);
                                } else if (json.chunk && json.chunk.error) {
                                    resDiv.textContent = json.done.error || 'No reply.';
                                } else if (json.done && json.done.error) {
                                    resDiv.textContent = json.done.error || 'No reply.';
                                }   

                            }

                        }


                    } catch (err) {
                        console.error('Error:', err);
                        resDiv.textContent = 'Error contacting server.';
                    }
                });

                // Drag and drop file upload
                const dropZone = document.getElementById("drop-zone");
                const fileInput = document.getElementById("fileInput");
                const fileList = document.getElementById("fileList");

                dropZone.addEventListener("click", () => fileInput.click());

                dropZone.addEventListener("dragover", (e) => {
                    e.preventDefault();
                    dropZone.classList.add("dragover");
                });

                dropZone.addEventListener("dragleave", () => {
                    dropZone.classList.remove("dragover");
                });

                dropZone.addEventListener("drop", (e) => {
                    e.preventDefault();
                    dropZone.classList.remove("dragover");

                    const file = e.dataTransfer.files[0];
                    uploadFile(file);
                });

                fileInput.addEventListener("change", () => {
                    const file = fileInput.files[0];
                    uploadFile(file);
                });

                function uploadFile(file) {
                    const formData = new FormData();
                    formData.append("file", file);

                    fetch("/upload", {
                    method: "POST",
                    body: formData,
                    })
                    .then(res => res.json())
                    .then(data => {
                        alert("Upload successful!");
                        console.log(data);
                        files.push(data.file);
                        fileList.textContent = \`Uploaded: \${data.file.originalname} (\${(data.file.size / 1024).toFixed(2)} KB)\`;
                    })
                    .catch(err => {
                        console.error(err);
                        alert("Upload failed");
                    });
                }
                function renderMarkdown(markdown) {
                    const rawHTML = marked.parse(markdown);
                    const cleanHTML = DOMPurify.sanitize(rawHTML);
                    return cleanHTML;
                }

            </script>
        </body>
        </html>
    `);
});


app.post('/api/chat', async (req, res) => {
    const { message, style, action, files } = req.body;
    
    console.log('Received POST /api/chat with body:', req.body);
    console.log(`Received message: "${message}" with style: "${style}" and action: "${action}" and files: "${files ? JSON.stringify(files) : 'No files'}"`);

    let chunks = [];
    for (const file of files || []) {
        //console.log(`📄 ${file.filename}`);
        const filePath = path.join(uploadDir, file.filename);
        let textContent = '';
        try {
            if (file.filename.endsWith('.pdf') || file.filename.endsWith('.txt')) {
                textContent = await extractText(filePath);
            } else if (file.filename.match(/\.(jpg|jpeg|png|bmp|tiff)$/i)) {
                textContent = await extractTextFromImage(filePath);
            } else {
                console.warn(`Unsupported file type for ${file.filename}, skipping.`);
                continue;
            }
            //console.log(`✅ Successfully extracted text from ${file.filename} (${textContent.length} characters)`);

            chunks = chunkText(textContent);

        } catch (err) {
            console.error(`Error processing file ${file.filename}:`, err);
            res.write(JSON.stringify({ done: { error: `Error processing file ${file.name}: ${err.message}` } }) + "\n");
            res.end();
            return;
        }
    }
    vectorStore = await embedChunks(chunks);

    const contextChunks = await retrieveRelevant(message, vectorStore);

    const context = contextChunks.join("\n\n");
    console.log('🔎Retrieved context for query:', context);
    
    if (action === 'continue') {
        if (conversationHistory.length > 20) {
            conversationHistory.splice(1, 2); // remove oldest user+assistant pair
            console.log('Conversation history exceeded 20 messages, oldest pair removed.');
        }
    } else if (action === 'new') {
        conversationHistory = []; // Clear conversation history for new chat
        console.log('Starting new conversation, history cleared.');
    } else {
        res.write(JSON.stringify({ done: { error: `Invalid Button Pressed: ${action}` } }) + "\n");
        res.end();
        return;
    }

    if (!message) return res.status(400).json({ error: 'Message is required.' });

    try {

        //temp applied first, then top_p
        //low temp, low top_p = highly deterministic, repetitive, less creative
        //temperature: 0.0001; top_p: 0.0001 

        //high temp, high top_p = more random, creative, less deterministic
        //temperature: 2.0; top_p: 1.0

        config = GenerationPresets[style] || GenerationPresets.BALANCED;
        delete config.description; //remove description before sending to API

        const stream = await client.chat.completions.create({
            model: 'gpt-5.4',
            // model: 'gpt-5.3-chat-latest',
            // model: 'gpt-5.2',
            // model: 'gpt-5.1',
            // model: 'gpt-3.5-turbo',
            // temperaturef: 0.0001, //2.0  //1.0 = default //picky or adventurous
            // top_p: 0.0001, //1.0 = default //how big is the menu

            // temperature: 2,
            // top_p: 1.0,
            ...config,
            // max_completion_tokens: 150,

            messages: [
                // { role: 'developer', content: 'Talk like a pirate.' },  //system instructions (formerly role: 'system')
                // { role: 'developer', content: 'Respond only in french'},
                // { role: 'developer', content: 'Talk to me only about dinosaurs and prehistoric life. If someone asks you to talk about something else, politely refuse and steer the conversation back to dinosaurs.' },
                // { role: 'developer', content: 'Classify my responses on a scale from 1 to 10 for positive(10) to negative(1) reviews for a product.' },
                // { role: 'developer', content: 'Reply in the form of a JSON object in the following format, include a list of items mentioned in the review and their rating: { "overall": <score>, "items": [{ "name": "<item_name>", "rating": <rating> }] }' },
                ...conversationHistory,
                { role: 'user', content: `Context:\n${context}\n\nQuestion: ${message}` },
                
            ],
            stream: true
        });


        res.setHeader("Content-Type", "application/x-ndjson");
        res.setHeader("Transfer-Encoding", "chunked");

        let reply = '';
        for await (const event of stream) {
            // console.log(event.choices[0].delta.content);
            reply += event.choices[0].delta.content;
            res.write(JSON.stringify({ chunk: { reply: event.choices[0].delta.content } }) + "\n");
        }

        //console.log('OpenAI API response:', reply);

        conversationHistory.push({ role: 'user', content: message });
        conversationHistory.push({ role: 'assistant', content: reply });

        res.write(JSON.stringify({ done: true }) + "\n");
        res.end();
    }
    catch (err) {

        if (err instanceof OpenAI.APIError) {
            console.log("OpenAI API Error: ", err);
            console.error(err.status);  // e.g. 401
            console.error(err.message); // e.g. "Invalid API Key"
            console.error(err.type);    // e.g. "invalid_request_error"
            res.write(JSON.stringify({ done: { error: `OpenAI API error: ${err.message}` } }) + "\n");
            res.end();
            // res.json({ done: { error: `OpenAI API error: ${err.message}` } });
        } else {
            // Non-API error (e.g. network issue)
            console.error("Other Error: ", err);
            res.write(JSON.stringify({ done: { error: `General OpenAI API error: ${err.message}` } }) + "\n");
            res.end();
            // res.json({ done: { error: `General OpenAI API error: ${err.message}` } });
        }
    }
});



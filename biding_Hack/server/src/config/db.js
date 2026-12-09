import mongoose from 'mongoose';

export async function connectDB(uri) {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, {
    dbName: 'hackathon_bidding',
    maxPoolSize: 50,
    serverSelectionTimeoutMS: 5000,
  });
  console.log(`[DB] Connected to MongoDB: ${mongoose.connection.host}`);
}

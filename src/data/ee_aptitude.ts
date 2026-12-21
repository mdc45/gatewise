import { seededQuestion as q } from "./seed";

export const EE_APTITUDE_QUESTIONS = [
  q("ee-apt-extra-work", { branch:"EE",subject:"General Aptitude",topic:"Quantitative Aptitude",subtopic:"Time and work",type:"NAT",difficulty:"Easy",marks:1,prompt:"A can complete a task in 6 days. What fraction of the task does A complete in one day?",answer:"0.1667",explanation:"A's daily work rate is 1/6 of the task, approximately 0.1667." ,isPYQ:false }),
  q("ee-apt-extra-speed", { branch:"EE",subject:"General Aptitude",topic:"Quantitative Aptitude",subtopic:"Speed, time and distance",type:"NAT",difficulty:"Easy",marks:1,prompt:"A vehicle travels 150 km in 3 hours at constant speed. Find its speed in km/h.",answer:"50",explanation:"Speed=distance/time=150/3=50 km/h." ,isPYQ:false }),
  q("ee-apt-extra-percent", { branch:"EE",subject:"General Aptitude",topic:"Quantitative Aptitude",subtopic:"Percentages",type:"MCQ",difficulty:"Easy",marks:1,prompt:"A value increases from 80 to 100. The percentage increase is:",options:["20%","25%","80%","125%"],answer:"25%",explanation:"Percentage increase=(100−80)/80×100=25%. Divide by the original value, not the new value." ,isPYQ:false }),
  q("ee-apt-extra-average", { branch:"EE",subject:"General Aptitude",topic:"Quantitative Aptitude",subtopic:"Averages",type:"NAT",difficulty:"Easy",marks:1,prompt:"The average of 6, 8, 10, and 12 is:",answer:"9",explanation:"The sum is 36 and there are four values, so the mean is 36/4=9." ,isPYQ:false })
];

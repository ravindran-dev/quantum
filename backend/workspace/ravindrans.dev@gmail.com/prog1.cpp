#include <bits/stdc++.h>
using namespace std;

int main(){
    int t;
    cin>>t;
    vector<int>arr(t,0);
    for (int i=0;i<t;i++){
        cin>>arr[i];
    }
    int pa,pb;
    cin>>pa;
    cin>>pb;
    int sum=0;
    for (int i=0;i<t;i++){
        sum+=arr[i];

    }
    vector<bool>dp(t+1,false);
    dp[0]=true;
    for (int i:arr){
        for (int s=sum;s>=i;--s){
            dp[s]=dp[s]||dp[s-i];
        }
    }
    int ans=INT_MAX;
    for (int i=0;i<=sum;i++){
        if (dp[i]){
            int a=i*pa;
            int b=(sum-i)*pb;
            ans=min(ans,max(a,b));
        }
    }
    cout<<ans<<endl;

}
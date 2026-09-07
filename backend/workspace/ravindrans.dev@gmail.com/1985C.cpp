#include <bits/stdc++.h>
using namespace std;

int main() {
    int t;
    cin>>t;
    while(t--){
        int n;
        cin>>n;
        int c=0;
        long long sum=0;
        long long maxm=0;
        for (int i=0;i<n;i++){
            long long x;
            cin>>x;
            sum+=x;
            maxm=max(maxm,x);
            if (sum-maxm==maxm){
                c++;
            }
        }
        
        cout<<c<<endl;
    }
    return 0;
}